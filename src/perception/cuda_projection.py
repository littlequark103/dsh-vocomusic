"""Optional FP32 linear layers via the Windows CUDA driver. No CUDA toolkit.

Only the four large, fixed-width projections of each transformer block use
this kernel. The existing signal processing and model reader stay on CPU.
The PTX is static plugin code: no model, project or request supplies code.
"""
import ctypes as C
import os
import threading
import numpy as np
from scipy.special import ndtr


class CudaError(RuntimeError):
    pass


# C = A @ B.T, row major. A CTA computes a 64x64 tile. Each of its 256
# threads stages four floats per input and accumulates a 4x4 sub-tile.
# The extra shared column avoids bank conflicts on transposed B accesses.
def _kernel():
    lines = ['''.version 6.0
.target sm_50
.address_size 64
.visible .entry project(.param .u64 A, .param .u64 B, .param .u64 D,
                        .param .u32 K, .param .u32 N) {
.reg .pred p;
.reg .u32 tx,ty,bx,by,k,n,row,col,t,i,j,s,sa,sb,idx;
.reg .u64 a,b,d,ptr;
.reg .f32 x<4>,y<4>,z<16>;
.shared .align 16 .b8 tile[8704];
ld.param.u64 a,[A]; ld.param.u64 b,[B]; ld.param.u64 d,[D];
ld.param.u32 k,[K]; ld.param.u32 n,[N];
mov.u32 tx,%tid.x; mov.u32 ty,%tid.y;
mov.u32 bx,%ctaid.x; mov.u32 by,%ctaid.y;
mul.lo.u32 row,by,64; mul.lo.u32 col,bx,64;
mad.lo.u32 t,ty,16,tx;
shr.u32 i,t,2; and.b32 j,t,3; shl.b32 j,j,2;
mad.lo.u32 s,i,17,j; shl.b32 s,s,2;
add.u32 idx,row,i; mad.lo.u32 idx,idx,k,j;
mul.wide.u32 ptr,idx,4; add.u64 a,a,ptr;
add.u32 idx,col,i; mad.lo.u32 idx,idx,k,j;
mul.wide.u32 ptr,idx,4; add.u64 b,b,ptr;
mul.lo.u32 sa,ty,68; mul.lo.u32 sb,tx,68;
mov.u32 idx,tile; add.u32 s,s,idx; add.u32 sa,sa,idx; add.u32 sb,sb,idx;
add.u32 row,row,ty; add.u32 col,col,tx;''']
    lines.extend(f'mov.f32 z{r},0f00000000;' for r in range(16))
    lines.append('''loop:
ld.global.v4.f32 {x0,x1,x2,x3},[a];
ld.global.v4.f32 {y0,y1,y2,y3},[b];''')
    for r in range(4):
        lines.append(f'st.shared.f32 [s+{4*r}],x{r};')
        lines.append(f'st.shared.f32 [s+{4352+4*r}],y{r};')
    lines.append('bar.sync 0;')
    for h in range(16):
        for r in range(4):
            off = 68*16*r+4*h
            lines.append(f'ld.shared.f32 x{r},[sa+{off}];')
            lines.append(f'ld.shared.f32 y{r},[sb+{4352+off}];')
        for r in range(16):
            lines.append(f'fma.rn.f32 z{r},x{r//4},y{r%4},z{r};')
    lines.append('''bar.sync 0;
add.u64 a,a,64; add.u64 b,b,64;
sub.u32 k,k,16; setp.ne.u32 p,k,0; @p bra loop;''')
    for r in range(4):
        lines.append('mad.lo.u32 idx,row,n,col; mul.wide.u32 ptr,idx,4; add.u64 ptr,d,ptr;')
        for c in range(4):
            lines.append(f'st.global.f32 [ptr+{64*c}],z{r*4+c};')
        lines.append('add.u32 row,row,16;')
    # Bias + GELU in place. Abramowitz & Stegun 26.2.17 approximates the
    # normal CDF to <7.5e-8 (before fp32 rounding), unlike a tanh shortcut.
    lines.append('''ret; }
.visible .entry activate(.param .u64 H, .param .u64 Bias) {
.reg .u64 addr,base,offset;
.reg .u32 idx,tid,width,bid;
.reg .f32 x,u,t,v,y,b;
.reg .pred neg;
mov.u32 tid,%tid.x; mov.u32 width,%ntid.x; mov.u32 bid,%ctaid.x;
mad.lo.u32 idx,bid,width,tid;
ld.param.u64 base,[H]; mul.wide.u32 offset,idx,4; add.u64 addr,base,offset;
ld.global.f32 x,[addr];
and.b32 idx,idx,2047; ld.param.u64 base,[Bias]; mul.wide.u32 offset,idx,4;
add.u64 base,base,offset; ld.global.f32 b,[base];
add.f32 x,x,b; abs.f32 u,x; setp.lt.f32 neg,x,0.0;
fma.rn.f32 t,u,0.2316419,1.0; rcp.rn.f32 t,t;
mul.f32 v,u,u; mul.f32 v,v,-0.7213475204444817; ex2.approx.f32 v,v;
mul.f32 v,v,0.3989422804014327;
fma.rn.f32 y,t,1.330274429,-1.821255978;
fma.rn.f32 y,t,y,1.781477937;
fma.rn.f32 y,t,y,-0.356563782;
fma.rn.f32 y,t,y,0.319381530;
mul.f32 y,y,t; mul.f32 y,y,v;
@!neg sub.f32 y,1.0,y;
mul.f32 x,x,y; st.global.f32 [addr],x;
ret; }''')
    return '\n'.join(lines).encode('ascii')


class Projection:
    # Fixed scratch (~72 MiB); one shared stream, CPU stages can overlap it.
    ROWS = 4096

    def __init__(self):
        self.context = C.c_void_p()
        self.lock = threading.Lock()
        if os.name != 'nt' or C.sizeof(C.c_void_p) != 8:
            raise CudaError('CUDA 分离加速需要 64 位 Windows')
        try:
            # LOAD_LIBRARY_SEARCH_SYSTEM32, never the working or project folder.
            self.driver = C.WinDLL('nvcuda.dll', winmode=0x800)
            self.call('cuInit', 0)
            count = C.c_int()
            self.call('cuDeviceGetCount', C.byref(count))
            if not count.value:
                raise CudaError('没有可用的 CUDA 设备')
            device = C.c_int()
            self.call('cuDeviceGet', C.byref(device), 0)
            name = C.create_string_buffer(256)
            self.call('cuDeviceGetName', name, len(name), device)
            self.name = name.value.decode('utf-8', 'replace')
            self.call('cuCtxCreate_v2', C.byref(self.context), 0, device)
            module, self.fn = C.c_void_p(), C.c_void_p()
            self.call('cuModuleLoadData', C.byref(module), _kernel())
            self.call('cuModuleGetFunction', C.byref(self.fn), module, b'project')
            self.act = C.c_void_p()
            self.call('cuModuleGetFunction', C.byref(self.act), module, b'activate')
            self.a, self.b, self.d = C.c_uint64(), C.c_uint64(), C.c_uint64()
            for ptr, rows in ((self.a, self.ROWS), (self.b, 1024), (self.d, self.ROWS)):
                self.call('cuMemAlloc_v2', C.byref(ptr), C.c_size_t(rows*2048*4))
            # Probe actual allocation, JIT, launch, copy and arithmetic, not a
            # device name. Use exact binary fractions to avoid BLAS tolerance.
            a = (np.arange(77*512, dtype='f').reshape(77, 512) % 13 - 6)/8
            b = (np.arange(512*512, dtype='f').reshape(512, 512) % 17 - 8)/16
            if not np.array_equal(self(a, b), a @ b.T):
                raise CudaError('CUDA 投影自检值不符')
            # Check the fused path separately, including negative GELU inputs.
            first = np.tile(b, (4, 1))
            bias = np.linspace(-4, 4, 2048, dtype='f')
            last = np.eye(512, 2048, k=768, dtype='f')
            actual = self(a[:3], first, (bias, last))
            ref = (a[:3] @ first.T + bias)[:, 768:1280]
            if not np.allclose(actual, ref*ndtr(ref), atol=2e-6, rtol=1e-6):
                raise CudaError('CUDA 激活自检值不符')
        except Exception as exc:
            self.close()
            raise CudaError('CUDA 设备/驱动未通过自检：'+str(exc)[:180]) from exc

    def call(self, op, *args):
        try:
            status = getattr(self.driver, op)(*args)
        except (OSError, AttributeError) as exc:
            raise CudaError(f'{op}: {exc}') from exc
        if status:
            label = C.c_char_p()
            self.driver.cuGetErrorName(status, C.byref(label))
            raise CudaError(f'{op}: {(label.value or b"CUDA error").decode()} ({status})')

    def close(self):
        if self.context.value:
            self.driver.cuCtxDestroy_v2(self.context)
            self.context = C.c_void_p()

    def __call__(self, a, b, activation=None):
        with self.lock:
            self.call('cuCtxSetCurrent', self.context)
            return self._project(a, b, activation)

    def _upload(self, array):
        self.call('cuMemcpyHtoD_v2', self.b, C.c_void_p(array.ctypes.data), C.c_size_t(array.nbytes))

    def _launch(self, src, dst, rows, k, n):
        args = (src, self.b, dst, C.c_uint(k), C.c_uint(n))
        params = (C.c_void_p*len(args))(*(C.addressof(x) for x in args))
        self.call('cuLaunchKernel', self.fn, n//64, rows//64, 1, 16, 16, 1,
                  0, C.c_void_p(), params, C.c_void_p())

    def _project(self, a, b, activation):
        m, k = a.shape
        n, kb = b.shape
        if kb != k or (n, k) not in ((1536,512), (512,512), (2048,512), (512,2048)):
            raise ValueError('错误的 CUDA 投影形状')
        b = np.ascontiguousarray(b, dtype='f')
        if activation is not None:
            bias, second = (np.ascontiguousarray(x, dtype='f') for x in activation)
            if n != 2048 or bias.shape != (2048,) or second.shape != (512,2048):
                raise ValueError('错误的 CUDA 激活形状')
        out = np.empty(((m+63)//64*64, n if activation is None else 512), dtype='f')
        for start in range(0, m, self.ROWS):
            x = np.ascontiguousarray(a[start:start+self.ROWS], dtype='f')
            if len(x) % 64:
                x = np.pad(x, ((0, -len(x) % 64), (0, 0)))
            target = out[start:start+len(x)]
            if not start or activation is not None:
                self._upload(b)
            self.call('cuMemcpyHtoD_v2', self.a, C.c_void_p(x.ctypes.data), C.c_size_t(x.nbytes))
            self._launch(self.a, self.d, len(x), k, n)
            if activation is not None:
                self._upload(bias)
                params = (C.c_void_p*2)(C.addressof(self.d), C.addressof(self.b))
                self.call('cuLaunchKernel', self.act, len(x)*8, 1, 1, 256, 1, 1,
                          0, C.c_void_p(), params, C.c_void_p())
                self._upload(second)
                self._launch(self.d, self.a, len(x), 2048, 512)
            self.call('cuMemcpyDtoH_v2', C.c_void_p(target.ctypes.data), self.d if activation is None else self.a, C.c_size_t(target.nbytes))
        return out[:m]
