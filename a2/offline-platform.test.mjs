import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {join} from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'

const root=fileURLToPath(new URL('../',import.meta.url))
const python=join(root,'a2/runtime/python.exe'),entry=join(root,'render/voice_editor.py')
const windows={skip:process.platform!=='win32'||process.arch!=='x64'}
function check(...args){
  const stdout=execFileSync(python,['-I','-B','-u','-X','utf8',...args],{cwd:root,encoding:'utf8',timeout:30000})
  const result=JSON.parse(stdout.trim().split('\n').at(-1))
  assert.equal(result.ok,true)
  assert.match(result.versions.onnxruntime,/^\d+\./)
}

test('bundled A2 standalone check imports the real offline stack',windows,()=>check(entry,'check'))

test('A2 check without WMI uses native Windows version, never requests a subprocess and keeps the guard',windows,()=>{
  check('-c',`
import platform, runpy, sys
blocked = ('subprocess.Popen', 'os.system', 'os.spawn', 'os.startfile', 'socket.connect', 'socket.getaddrinfo')
attempts, queries = [], []
def observe(event, args):
    if event in blocked and args != ('guard-test',):
        attempts.append(event)
def verify_guard():
    for event in blocked:
        try:
            sys.audit(event, 'guard-test')  # synthetic events only, no real network or commands
        except RuntimeError as exc:
            assert '本地试唱禁止' in str(exc)
        else:
            raise AssertionError('unguarded: ' + event)
def deny_wmi(*args):
    queries.append(args)
    verify_guard()
    raise OSError('WMI unavailable')
sys.addaudithook(observe)
platform._wmi_query = deny_wmi
platform._uname_cache = None
original = platform._syscmd_ver
sys.argv = sys.argv[1:]
try:
    runpy.run_path(sys.argv[0], run_name='__main__')
except SystemExit as exc:
    assert exc.code == 0, exc.code
assert queries and not attempts, (queries, attempts)
assert platform._syscmd_ver is original
assert platform.system() == 'Windows'
assert platform.version() == '.'.join(map(str, sys.getwindowsversion().platform_version))
verify_guard()
`,entry,'check')
})
