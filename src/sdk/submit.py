"""Interpret a small, data-only score language. Run with -I -S -B -X utf8."""
import ast
from collections import ChainMap
from graphlib import CycleError, TopologicalSorter
import json
import operator
from fractions import Fraction
from pathlib import Path
import sys

# Isolated Python omits the script directory. Only the bundled SDK is trusted.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from eac_music import Project, Track, Phrase, Pattern, Section, midi, tick

SOURCE_LIMIT = 128 * 1024
OUTPUT_LIMIT = 8 * 1024 * 1024
MAX_SEQUENCE = 16384
MAX_NUMBER = 100_000_000
NUMBERS = (int, float, Fraction)
OPERATORS = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul,
             ast.Div: operator.truediv, ast.FloorDiv: operator.floordiv, ast.Mod: operator.mod}
COMPARE = {ast.Eq: operator.eq, ast.NotEq: operator.ne, ast.Lt: operator.lt,
           ast.LtE: operator.le, ast.Gt: operator.gt, ast.GtE: operator.ge}
FUNCTIONS = {'Project': Project, 'midi': midi, 'tick': tick, 'Phrase': Phrase, 'Pattern': Pattern}
LOOPS = {'range', 'enumerate', 'zip'}
HELPERS = {'len', 'round', 'abs', 'min', 'max'}
RESERVED = set(FUNCTIONS) | HELPERS | LOOPS
MOTIFS = {'reverse': Pattern.reverse, 'stretch': Pattern.stretch, 'shift': Pattern.shift,
          'velocity': Pattern.velocity}
METHODS = {
    Project: {'bar': Project.bar, 'tempo': Project.tempo, 'marker': Project.marker,
              'instrument': Project.instrument, 'vocal': Project.vocal, 'drums': Project.drums,
              'validate': Project.validate, 'section': Project.section},
    Section: {'bar': Section.bar},
    Phrase: {**MOTIFS, 'transpose': Phrase.transpose},
    Pattern: MOTIFS,
    Track: {'note': Track.note, 'notes': Track.notes, 'drums': Track.drums,
            'phrase': Track.phrase, 'chord': Track.chord, 'strum': Track.strum,
            'play': Track.play, 'play_pattern': Track.play_pattern, 'rig': Track.rig,
            'palm_mute': Track.palm_mute, 'slide': Track.slide,
            'hammer_on': Track.hammer_on, 'vibrato': Track.vibrato},
    list: {'append': list.append},
}
METHOD_NAMES = set().union(*METHODS.values())
ALLOWED = {ast.Module, ast.Assign, ast.AugAssign, ast.Expr, ast.Name, ast.Load, ast.Store,
           ast.ImportFrom, ast.alias, ast.Constant, ast.Tuple, ast.List, ast.Dict, ast.Subscript,
           ast.Call, ast.Attribute, ast.keyword, ast.BinOp, ast.UnaryOp, ast.USub, ast.UAdd,
           ast.For, ast.If, ast.IfExp, ast.Pass, ast.Compare, ast.BoolOp, ast.And, ast.Or,
           ast.Not, ast.In, ast.NotIn, ast.FunctionDef, ast.arguments, ast.arg, ast.Return,
           ast.ListComp, ast.comprehension, ast.Slice, *OPERATORS, *COMPARE}


class Returned(Exception):
    """Internal control transfer only. The score language cannot raise or catch."""


def require(condition, message):
    if not condition:
        raise ValueError(message)


def number(x):
    require(type(x) in NUMBERS and abs(x) <= MAX_NUMBER, '需要有限数字，绝对值不超过 1 亿')
    if type(x) is Fraction:
        require(max(x.numerator.bit_length(), x.denominator.bit_length()) <= 64, '分数精度过高')
    return x


def scalar(x):
    if type(x) is str:
        require(len(x) <= 4096, '字符串过长')
        x.encode('utf8')
    elif x is not None and type(x) is not bool:
        number(x)
    return x


class ScoreReader:
    def __init__(self):
        self.line = 1
        self.project = None
        self.env = {}
        self.globals = self.env
        self.functions = {}
        self.stack = []
        self.budget = 500_000

    def charge(self, count=1):
        self.budget -= count
        require(self.budget >= 0, '谱曲计算量超限，请分段简化')

    def check_tree(self, root):
        # Validate even unused branches, and reject attribute reads and rebinding
        # of helpers. Calls never use dynamic name resolution on the receiver.
        defined = [n.name for n in root.body if isinstance(n, ast.FunctionDef)]
        names = set(defined)
        require(len(names) == len(defined) <= 128, '函数名重复或超过 128 个')
        protected = RESERVED | names
        dependencies = {name: set() for name in defined}
        pending = [(root, None, 0, None)]
        count = 0
        while pending:
            node, parent, depth, in_function = pending.pop()
            self.line = getattr(node, 'lineno', self.line)
            count += 1
            require(count <= 24000 and depth <= 64, '片段过长或嵌套过深')
            require(type(node) in ALLOWED, '不支持的语法：' + type(node).__name__)
            if isinstance(node, ast.ImportFrom):
                require(not node.level and node.module == 'eac_music' and
                        all(a.name in FUNCTIONS and not a.asname for a in node.names),
                         '仅允许 from eac_music import Project, Phrase, Pattern, tick, midi')
            elif isinstance(node, ast.FunctionDef):
                a = node.args
                require(parent is root and not node.name.startswith('_') and node.name not in RESERVED,
                        '仅允许顶层命名函数，不可覆盖内置接口')
                require(not (node.decorator_list or node.returns or getattr(node, 'type_params', ()) or
                             a.vararg or a.kwarg or a.posonlyargs or a.kwonlyargs), '只支持普通函数形参')
                params = {arg.arg for arg in a.args}
                require(len(params) == len(a.args) <= 32 and not params & protected and
                        all(not p.startswith('_') or p == '_' for p in params) and
                        not any(arg.annotation for arg in a.args), '函数形参无效或重复')
                for d in a.defaults:
                    require(isinstance(d, ast.Constant) or isinstance(d, ast.UnaryOp) and
                            isinstance(d.op, (ast.UAdd, ast.USub)) and isinstance(d.operand, ast.Constant),
                            '函数默认参数须为标量常量')
                in_function = node.name
            elif isinstance(node, ast.Return):
                require(in_function, 'return 只能在函数中使用')
            elif isinstance(node, ast.ListComp):
                require(len(node.generators) == 1 and not node.generators[0].is_async,
                        '列表推导只支持一个同步 for')
            elif isinstance(node, ast.Name):
                require(not node.id.startswith('_') or node.id == '_', '不可用的变量名')
                if isinstance(node.ctx, ast.Store):
                    require(node.id not in protected, '不可覆盖内置接口或函数')
            elif isinstance(node, ast.keyword):
                require(node.arg and not node.arg.startswith('_'), '不支持展开或私有参数')
            elif isinstance(node, ast.Attribute):
                require(isinstance(parent, ast.Call) and parent.func is node and node.attr in METHOD_NAMES,
                        '只能调用白名单谱曲方法，禁止属性读取和 save')
            elif isinstance(node, ast.Call):
                f = node.func
                if in_function and isinstance(f, ast.Name) and f.id in names:
                    dependencies[in_function].add(f.id)
                loop = isinstance(parent, (ast.For, ast.comprehension)) and parent.iter is node
                if isinstance(parent, ast.Call) and isinstance(parent.func, ast.Name):
                    loop |= parent.func.id in ('enumerate','zip') and node in parent.args
                require(isinstance(f, ast.Attribute) or isinstance(f, ast.Name) and
                        f.id in protected and (f.id not in LOOPS or loop), '不支持此调用')
            elif isinstance(node, ast.Constant):
                scalar(node.value)
            elif isinstance(node, ast.Subscript):
                require(isinstance(node.ctx, ast.Load), '下标只可读取')
            pending.extend((child, node, depth + 1, in_function) for child in ast.iter_child_nodes(node))
        try:
            TopologicalSorter(dependencies).prepare()
        except CycleError as error:
            raise ValueError('不允许递归或相互递归') from error

    def measure(self, value, forbidden=None, depth=0, handles=False):
        # Count expanded size, not object identities: repeated references cost
        # as much as copies when passed to the SDK or rendered as diagnostics.
        self.charge()
        require(depth <= 12, '容器嵌套过深')
        if type(value) in (tuple, list, dict):
            require(value is not forbidden, '列表不能包含自身')
            require(len(value) <= MAX_SEQUENCE, '容器过大')
            children = value.items() if type(value) is dict else value
            return 1 + sum(self.measure(item, forbidden, depth + 1, handles) for item in children)
        if handles and type(value) in (Track, Project, Section, Pattern, Phrase):
            return 1  # opaque: no attribute access, never passed inside SDK data
        scalar(value)
        size = len(value) if type(value) is str else 0
        self.charge(size)
        return 1 + size

    def invoke(self, name, args, kwargs):
        require(name in self.functions, '调用前需先定义函数：' + name)
        require(name not in self.stack and len(self.stack) < 12, '不允许递归，调用深度最多 12 层')
        params, defaults, body = self.functions[name]
        self.charge(1 + len(params))
        require(len(args) <= len(params) and set(kwargs) <= set(params[len(args):]), '函数参数未知或重复')
        local = dict(defaults)
        local.update(zip(params, args))
        local.update(kwargs)
        require(len(local) == len(params), '缺少函数参数：' + name)
        saved = self.env
        self.env = ChainMap(local, self.globals)
        self.stack.append(name)
        try:
            self.run(body)
        except Returned as result:
            return result.args[0]
        finally:
            self.env = saved
            self.stack.pop()

    def helper(self, name, args):
        if name == 'len':
            require(len(args) == 1 and type(args[0]) in (str, tuple, list, dict), 'len 需要一个容器')
            return len(args[0])
        if name == 'abs':
            require(len(args) == 1, 'abs 需要一个数')
            return abs(number(args[0]))
        if name == 'round':
            require(len(args) == 1 or len(args) == 2 and type(args[1]) is int and abs(args[1]) <= 12,
                    'round 精度为 ±12 以内整数')
            return number(round(number(args[0]), *args[1:]))
        if len(args) == 1:
            args = args[0]
        require(type(args) in (tuple, list) and args, 'min/max 需要非空数字序列')
        self.charge(len(args))
        return (min if name == 'min' else max)(map(number, args))

    def track_budget(self, name, args, kwargs):
        def param(pos, label):
            return args[pos] if len(args) > pos else kwargs.get(label)

        repeat = kwargs.get('repeat', 1)
        require(type(repeat) is int and 1 <= repeat <= MAX_SEQUENCE, 'repeat 超出范围')
        count = {'rig': 0, 'hammer_on': 2}.get(name, 1)
        if name in ('play', 'play_pattern'):
            label, kind = ('phrase', Phrase) if name == 'play' else ('pattern', Pattern)
            motif = param(0, label)
            require(type(motif) is kind, name + ' 需要 ' + kind.__name__)
            # Only the exact first parameter may be a motif, never nested SDK data.
            self.measure((args[1:], {k:v for k,v in kwargs.items() if args or k != label}))
            count = len(motif._rows)
            if name == 'play_pattern':
                pitches = param(1, 'pitches')
                require(type(pitches) in (tuple, list), 'pitches 需要列表或元组')
                count *= len(pitches)
        else:
            cost = self.measure((args, kwargs))
            self.charge(cost * (repeat - 1))
            sequence = {'notes': (0, 'rows'), 'drums': (0, 'hits'), 'chord': (2, 'pitches'),
                        'strum': (2, 'pitches'), 'phrase': (2, 'notes')}.get(name)
            if sequence:
                rows = param(*sequence)
                require(type(rows) in (tuple, list), sequence[1] + ' 需要列表或元组')
                count = len(rows)
            if name == 'vibrato':
                cycles = kwargs.get('cycles', 3)
                require(type(cycles) is int and 1 <= cycles <= 64, '揉音周期数需为 1–64')
                self.charge(3 * (8*cycles+1))
        self.charge(8 * count * repeat)
        require(self.project._count + count * repeat <= 24000, '一次提交最多 24000 个事件')

    def call(self, node):
        f = node.func
        obj = self.expr(f.value) if isinstance(f, ast.Attribute) else None
        args = [self.expr(v) for v in node.args]
        kwargs = {kw.arg: self.expr(kw.value) for kw in node.keywords}
        self.line = node.lineno
        require(len(kwargs) == len(node.keywords), '参数重复')
        if isinstance(f, ast.Name):
            if f.id in HELPERS:
                require(not kwargs, '数值辅助函数仅接受位置参数')
                return self.helper(f.id, args)
            if f.id not in FUNCTIONS:
                return self.invoke(f.id, args, kwargs)
            self.measure((args, kwargs))
            if f.id in ('Phrase', 'Pattern'):
                return FUNCTIONS[f.id](*args, **kwargs)
            if f.id == 'Project':
                require(self.project is None, '每次只提交一个 Project')
                self.project = Project(*args, **kwargs)
                return self.project
            return number(FUNCTIONS[f.id](*args, **kwargs))
        method = METHODS.get(type(obj), {}).get(f.attr)
        require(method, '该对象不支持此方法')
        if type(obj) is list:
            require(len(obj) < MAX_SEQUENCE and len(args) == 1 and not kwargs, 'append 只接受一个值，列表长度受限')
            self.measure(args[0], forbidden=obj, handles=True)
            return obj.append(args[0])
        if type(obj) is Track:
            self.track_budget(f.attr, args, kwargs)
        else:
            self.measure((args, kwargs))
        if type(obj) in (Pattern, Phrase):
            self.charge(6 * len(obj._rows))
        elif f.attr == 'validate':
            self.charge(100 + 8 * obj._count)
        elif f.attr == 'tempo':
            self.charge(len(obj._data['tempo']))
        result = method(obj, *args, **kwargs)
        return number(result) if f.attr == 'bar' else result

    def expr(self, node):
        self.charge()
        self.line = node.lineno
        if isinstance(node, ast.Constant):
            return node.value
        if isinstance(node, ast.Name):
            require(node.id in self.env, '未知变量：' + node.id)
            return self.env[node.id]
        if isinstance(node, ast.Call):
            return self.call(node)
        if isinstance(node, ast.ListComp):
            gen = node.generators[0]
            result = []
            saved = self.env
            self.env = ChainMap({}, saved)
            try:
                for value in self.iterate(gen.iter):
                    self.bind(gen.target, value)
                    if all(self.expr(condition) for condition in gen.ifs):
                        item = self.expr(node.elt)
                        self.measure(item, handles=True)
                        result.append(item)
            finally:
                self.env = saved
            return result
        if isinstance(node, (ast.Tuple, ast.List, ast.Dict)):
            if isinstance(node, ast.Dict):
                value = {}
                for k, v in zip(node.keys, node.values):
                    require(k is not None, '不允许字典展开')
                    key = self.expr(k)
                    require(type(key) in (int, str), '字典键须为字符串或整数')
                    value[key] = self.expr(v)
            else:
                value = (tuple if isinstance(node, ast.Tuple) else list)(self.expr(x) for x in node.elts)
            self.measure(value, handles=True)
            return value
        if isinstance(node, ast.Subscript):
            if isinstance(node.slice, ast.Slice):
                value = self.expr(node.value)
                parts = [self.expr(x) if x else None for x in (node.slice.lower,node.slice.upper,node.slice.step)]
                require(type(value) in (list,tuple,str) and all(x is None or type(x) is int for x in parts),
                        '切片需序列与整数下标')
                self.charge(len(value))
                return value[slice(*parts)]
            value, index = self.expr(node.value), self.expr(node.slice)
            require(type(value) in (list, tuple, str, dict) and type(index) in (int, str), '无效的下标')
            return value[index]
        if isinstance(node, ast.UnaryOp):
            x = self.expr(node.operand)
            if isinstance(node.op, ast.Not):
                return not x
            return -number(x) if isinstance(node.op, ast.USub) else number(x)
        if isinstance(node, ast.BinOp):
            return self.arithmetic(self.expr(node.left), node.op, self.expr(node.right))
        if isinstance(node, ast.IfExp):
            return self.expr(node.body if self.expr(node.test) else node.orelse)
        if isinstance(node, ast.BoolOp):
            for v in node.values:
                value = self.expr(v)
                if bool(value) == isinstance(node.op, ast.Or):
                    break
            return value
        if isinstance(node, ast.Compare):
            left = scalar(self.expr(node.left))
            for op, operand in zip(node.ops, node.comparators):
                right = self.expr(operand)
                if isinstance(op, (ast.In, ast.NotIn)):
                    require(type(right) in (list, tuple, dict, str), 'in 需要容器')
                    self.charge(len(right))
                    ok = (left in right) != isinstance(op, ast.NotIn)
                else:
                    ok = COMPARE[type(op)](left, scalar(right))
                if not ok:
                    return False
                left = scalar(right) if operand is not node.comparators[-1] else None
            return True
        raise ValueError('不支持的表达式')

    def arithmetic(self, left, op, right):
        if type(left) in (tuple, list) and type(left) is type(right) and isinstance(op, ast.Add):
            require(len(left)+len(right) <= MAX_SEQUENCE, '容器过大')
            self.measure((left, right), handles=True)
            return left + right
        if type(left) is str and type(right) is str and isinstance(op, ast.Add):
            self.charge(len(left) + len(right))
            return scalar(left + right)
        return number(OPERATORS[type(op)](number(left), number(right)))

    def bind(self, target, value):
        self.charge()
        if isinstance(target, ast.Name):
            self.env[target.id] = value
            return
        require(isinstance(target, (ast.Tuple, ast.List)) and type(value) in (tuple, list)
                and len(target.elts) == len(value), '解包数量不匹配')
        for key, part in zip(target.elts, value):
            self.bind(key, part)

    def iterate(self, node):
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in LOOPS:
            require(not node.keywords, '循环仅接受位置参数')
            if node.func.id == 'range':
                args = [self.expr(x) for x in node.args]
                require(all(type(x) is int for x in args), 'range 需要整数')
                items = range(*args)
                require(len(items) <= MAX_SEQUENCE, '循环过长')
                self.charge(len(items))
                return items
            if node.func.id == 'zip':
                require(1 <= len(node.args) <= 16, 'zip 接受 1–16 个序列')
                return zip(*(self.iterate(x) for x in node.args))
            require(1 <= len(node.args) <= 2, 'enumerate 参数错误')
            items = self.iterate(node.args[0])
            start = self.expr(node.args[1]) if len(node.args) == 2 else 0
            require(type(start) is int and abs(start) + MAX_SEQUENCE <= MAX_NUMBER, 'enumerate 起点越界')
            return enumerate(items, start)
        items = self.expr(node)
        require(type(items) in (tuple, list, dict, str), '循环需要 range、enumerate 或容器')
        self.charge(len(items))
        return tuple(items)

    def run(self, body):
        for node in body:
            self.charge()
            self.line = node.lineno
            if isinstance(node, ast.FunctionDef):
                names = [x.arg for x in node.args.args]
                defaults = [self.expr(x) for x in node.args.defaults]
                self.functions[node.name] = (names, dict(zip(names[len(names)-len(defaults):], defaults)), node.body)
            elif isinstance(node, ast.Return):
                raise Returned(self.expr(node.value) if node.value is not None else None)
            elif isinstance(node, ast.Assign):
                value = self.expr(node.value)
                for target in node.targets:
                    self.bind(target, value)
            elif isinstance(node, ast.AugAssign):
                self.bind(node.target, self.arithmetic(self.expr(node.target), node.op, self.expr(node.value)))
            elif isinstance(node, ast.Expr):
                self.expr(node.value)
            elif isinstance(node, ast.For):
                for value in self.iterate(node.iter):
                    self.bind(node.target, value)
                    self.run(node.body)
                self.run(node.orelse)
            elif isinstance(node, ast.If):
                self.run(node.body if self.expr(node.test) else node.orelse)
            elif not isinstance(node, (ast.ImportFrom, ast.Pass)):
                raise ValueError('不支持的语句')

    def read(self, data):
        require(len(data) <= SOURCE_LIMIT, '片段超过 128 KiB')
        root = ast.parse(data.decode('utf-8-sig'), filename='<score>')
        self.check_tree(root)
        self.run(root.body)
        require(self.project is not None, '请先创建 Project')
        report = self.project.validate()
        project = dict(self.project._data, tracks=[t._data for t in self.project._tracks])
        out = json.dumps({'project': project, 'report': report}, ensure_ascii=False,
                         allow_nan=False, separators=(',', ':')).encode('utf8')
        require(len(out) <= OUTPUT_LIMIT, '输出超过 8 MiB')
        return out


if __name__ == '__main__':
    reader = ScoreReader()
    try:
        sys.stdout.buffer.write(reader.read(sys.stdin.buffer.read(SOURCE_LIMIT + 1)))
    except Exception as error:
        line = getattr(error, 'lineno', None) or reader.line
        text = error.msg if isinstance(error, SyntaxError) else str(error)
        detail = ' '.join(text.split())[:260] or '请检查片段语法与计算量'
        sys.stderr.buffer.write(f'第 {line} 行：{detail}\n'.encode('utf8', 'replace'))
        sys.exit(1)
