# PDF extraction dependencies

PlateHK uses the text, word, geometry and table readers from
[pdfplumber 0.11.9](https://pypi.org/project/pdfplumber/0.11.9/#files) under the
[MIT license](LICENSE.txt). The upstream distribution also requires Pillow for
image rendering. These builders never render images. Keep the extraction
modules here until a supported distribution can be installed with a clean
dependency audit. The optional Page.to_image method is unavailable.

All retained Python files are byte-for-byte copies of the 0.11.9 wheel.
The runtime requirements pin the same pdfminer.six and pypdfium2 versions
used before separating rendering. The normal pip-audit command still
resolves the full installed dependency tree. A second strict audit checks
the vendored upstream release using the wheel hash in audit.txt. The
parser cache also hashes every retained module.

To refresh, download the named pdfplumber wheel from PyPI and verify its
SHA-256 against audit.txt. Copy pdfplumber/**/*.py including top-level
modules except cli.py, display.py and ctm.py. Copy the wheel's license.
Check any changed upstream dependencies, update SHA256SUMS from the
verified files and compare the output of representative auction handouts.
Run the dependency checks and parser suite before publishing.
