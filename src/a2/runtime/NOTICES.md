# VocoMusic A2 — embedded runtime (Windows x64)

本目录仅用于 A2 离线推理。**不是完整 Python 开发环境**。无需安装 Python、pip 或激活虚拟环境。仅使用本目录内相对导入路径，不执行 `site`、用户的 `.pth` 或环境变量中的 Python 搜索路径。调用方式：`python.exe -I -B -X utf8 <worker> check`。Windows 还须具有兼容的 [Visual C++ x64 运行库](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist)（包括 ONNX Runtime 需要的 `MSVCP140.dll` 和 `MSVCP140_1.dll`）。本目录不含歌手、推理模型、声码器权重、用户配置、作品或采样。

## Python

CPython 3.12.10, Python Software Foundation. [Official Windows embeddable package (64-bit)](https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip). ZIP SHA-256: `4acbed6dd1c744b0376e3b1cf57ce906f9dc9e95e68824584c8099a63025a3c3`. See `LICENSE.txt` for PSF and bundled software terms. The distribution uses the original `python312.zip` (including PSF-supplied standard-library bytecode), omits `pythonw.exe` and the original catalog, and sets `python312._pth` to the local standard library, runtime and dependencies. No generated `.pyc` or virtual environment is distributed. This is a pinned Windows build, not a promise of current security maintenance; review updates before release.

## Python dependencies

All paths below relative to `Lib/site-packages`. The package versions match A2 requirements. Included wheel files were checked against their installed SHA-256 RECORD entries before staging. This is not an independent signature of the wheel publisher. Runtime-only selection: development artifacts, command launchers, installer metadata, tests, examples, ONNX sample models and training/conversion tools omitted. Upstream build-machine directory strings in NumPy/SciPy `__config__.py` diagnostic fields were replaced with `<build path omitted>`. Example paths in NumPy and SciPy docstrings were made generic. ONNX Runtime's optional VC++ diagnostic in `_pybind_state.py` uses `windir` as the fallback for `SystemRoot` instead of assuming a specific drive letter. The SoundFile library was replaced at packaging as described below. Preserve all license and notice files with the package.

| Project/version and source links | Primary license(s) | License files, including notices for bundled components |
|---|---|---|
| [NumPy 2.3.5](https://pypi.org/project/numpy/2.3.5/) | BSD-3-Clause + bundled terms | `numpy-2.3.5.dist-info/LICENSE.txt`, `numpy/_core/include/numpy/random/LICENSE.txt`, `numpy/random/LICENSE.md`, `numpy/ma/LICENSE` |
| [SciPy 1.18.1](https://pypi.org/project/scipy/1.18.1/) | BSD-3-Clause + bundled terms | `scipy-1.18.1.dist-info/LICENSE.txt`, `scipy/_lib/_uarray/LICENSE`, `scipy/fft/_duccfft/LICENSE.md`, `scipy/integrate/LICENSE_DOP`, `scipy/spatial/qhull_src/COPYING_QHULL.txt` |
| [ONNX Runtime 1.32.0](https://pypi.org/project/onnxruntime/1.32.0/) | MIT + bundled terms | `onnxruntime/LICENSE`, `onnxruntime/ThirdPartyNotices.txt`, `onnxruntime/Privacy.md` |
| [SoundFile 0.14.0](https://pypi.org/project/soundfile/0.14.0/) | BSD-3-Clause wrapper, LGPL and BSD audio libraries | `soundfile-0.14.0.dist-info/LICENSE`, `_soundfile_data/COPYING`, `licensing/license_notes.md` |
| [PyYAML 6.0.5](https://pypi.org/project/PyYAML/6.0.5/) | MIT | `pyyaml-6.0.5.dist-info/licenses/LICENSE` |
| [pypinyin 0.55.0](https://pypi.org/project/pypinyin/0.55.0/) | MIT | `pypinyin-0.55.0.dist-info/licenses/LICENSE.txt` |
| [cffi 2.1.1](https://pypi.org/project/cffi/2.1.1/) | MIT-0 | `cffi-2.1.1.dist-info/licenses/LICENSE` |
| [flatbuffers 26.12.11](https://pypi.org/project/flatbuffers/26.12.11/) | Apache-2.0 | `flatbuffers-26.12.11.dist-info/licenses/LICENSE` |
| [packaging 26.4](https://pypi.org/project/packaging/26.4/) | Apache-2.0 OR BSD-2-Clause | `packaging-26.4.dist-info/licenses/LICENSE`, `LICENSE.APACHE`, `LICENSE.BSD` |
| [protobuf 7.37.1](https://pypi.org/project/protobuf/7.37.1/) | BSD-3-Clause | `protobuf-7.37.1.dist-info/LICENSE` |
| [pycparser 3.12](https://pypi.org/project/pycparser/3.12/) | BSD-3-Clause | `pycparser-3.12.dist-info/licenses/LICENSE` |
| [typing_extensions 4.16.0](https://pypi.org/project/typing-extensions/4.16.0/) | PSF-2.0 | `typing_extensions-4.16.0.dist-info/licenses/LICENSE` |

## Redistribution and replacement

`_soundfile_data/libsndfile_x64.dll` is the same [libsndfile 1.2.2](https://github.com/libsndfile/libsndfile/tree/1.2.2) WAV-capable LGPL build used for FluidSynth, **not** the wheel's full-codec DLL. Corresponding source, build instructions and notices are included in `sound/fluid-win64/` in the plugin. Wheel metadata and original upstream notices may describe additional codecs not shipped in this build. Users may replace it with a compatible build and rebuild the integrity manifest and its pin in their own plugin copy. The integrity check distinguishes the original package from changed installations; it is not a licensing restriction. Reverse engineering to debug modifications to LGPL libraries is permitted. Check bundled notices, compiler runtimes and redistribution rights for the intended distribution channel before publication. None of these terms grants rights to separately installed voicebanks or models.
