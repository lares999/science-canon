# One entry point for the canon. No dependencies beyond python3 and git.
.PHONY: all build check publish clean

all: check

build:
	python3 packs/science-pilot/tools/build_claims.py
	python3 packs/normative-science/tools/build_constants.py

check: build
	@echo "› the rebuild must be byte-identical to what is committed"
	@git diff --exit-code
	python3 packs/science-pilot/tools/check_pack.py
	python3 packs/normative-science/tools/check_pack.py
	python3 exchange/selftest.py

publish:
	python3 exchange/publish.py --all --canon science --out exchange/out

clean:
	find . -name __pycache__ -type d -prune -exec rm -rf {} +
