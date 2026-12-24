# Convenience targets for the FRAMEWORK repo. Each wraps the commands documented in AGENTS.md
# and CLAUDE.md; run `make` (or `make help`) for the list. Python targets run from reader/, so
# PY is relative to it and defaults to the repo-root .venv (override with `make PY=… check`);
# the frontend targets use npm.
# Windows users without make can run the same commands directly (see AGENTS.md).

PY ?= ../.venv/bin/python
PYTHON ?= python3.12
READER := reader
FRONTEND := reader/frontend
FAST_TESTS := --ignore=tests/test_browser_parity.py --ignore=tests/test_milestone2_browser.py --ignore=tests/test_milestone3_browser.py

.PHONY: help install run test test-all coverage lint check build sbom baselines-linux

help:
	@echo "make install    create .venv, install Python dev lock and frontend deps"
	@echo "make run        start the local server (uvicorn --reload on 127.0.0.1:8000)"
	@echo "make test       non-browser test suite (~2 s)"
	@echo "make test-all   full pytest suite (browser suites run when Playwright is installed)"
	@echo "make coverage   non-browser suite with a coverage report"
	@echo "make lint       ruff, mypy, tsc --noEmit and oxlint"
	@echo "make check      lint + fast tests"
	@echo "make build      rebuild reader/static/dist + build-stamp.json (commit the result)"
	@echo "make sbom       write a CycloneDX SBOM to sbom.cdx.json"
	@echo "make baselines-linux  record reader/tests/baselines/linux/*.png in Docker"

install:
	$(PYTHON) -m venv .venv
	.venv/bin/pip install -r reader/requirements-dev.txt
	cd $(FRONTEND) && npm ci

run:
	cd $(READER) && $(PY) -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload

test:
	cd $(READER) && $(PY) -m pytest tests -q $(FAST_TESTS)

test-all:
	cd $(READER) && $(PY) -m pytest tests -q

coverage:
	cd $(READER) && $(PY) -m pytest tests -q --cov=app --cov-report=term $(FAST_TESTS)

lint:
	cd $(READER) && $(PY) -m ruff check app tests
	cd $(READER) && $(PY) -m mypy app
	cd $(FRONTEND) && npx tsc --noEmit
	cd $(FRONTEND) && npm run lint

check: lint test

build:
	cd $(FRONTEND) && npm run build

sbom:
	cd $(READER) && $(PY) ../.github/scripts/generate_sbom.py --output ../sbom.cdx.json

baselines-linux:
	docker run --rm -v "$$(pwd)":/work -w /work python:3.12-slim bash -lc "apt-get update -qq && apt-get install -y -qq --no-install-recommends libatomic1 >/dev/null && pip install --no-cache-dir --require-hashes -r reader/requirements-dev.txt && python -m playwright install --with-deps chromium && cd reader && UPDATE_BASELINES=1 REQUIRE_BROWSER=1 python -m pytest tests/test_browser_parity.py -k 'DarkDesktopScreens or MobileScreens' -q && REQUIRE_BROWSER=1 python -m pytest tests/test_browser_parity.py -k 'DarkDesktopScreens or MobileScreens' -q"
