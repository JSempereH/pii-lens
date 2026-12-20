.PHONY: help install run check pdf-visual eval eval-rules eval-test clean desktop desktop-dev desktop-model desktop-model-download desktop-model-build

PY ?= python3
VENV := eval/.venv

help:
	@echo "make run        install if needed, then start the dev server"
	@echo "make install    install web dependencies"
	@echo "make check      typecheck, lint, format check, unit tests"
	@echo "make pdf-visual redact synthetic PDFs, compare pages pixel by pixel, write a gallery"
	@echo "                (PDF_VISUAL_DIR=/folder adds your own PDFs to the gallery)"
	@echo "make eval       full evaluation: data, detectors, metrics, calibration, docs/results.md"
	@echo "make eval-rules rules-only evaluation (no model download)"
	@echo "make eval-test  run the Python test suite"
	@echo "make desktop    build the desktop app (Linux: a .deb in desktop/target/release/bundle)"
	@echo "make desktop-dev run the desktop app from source"
	@echo "make desktop-model install the extended-detection model for the desktop app"
	@echo "make desktop-model-download download it from the GitHub release, then install it"
	@echo "make desktop-model-build produce that model from the published one (Python, ~2 GB)"

install:
	npm ci

# Installs when node_modules is missing or the lockfile changed since the last install. An existing
# node_modules without a stamp is trusted once, so nothing is reinstalled needlessly.
node_modules/.stamp: package-lock.json
	@[ -d node_modules ] && [ ! -f $@ ] || npm ci
	touch $@

run: node_modules/.stamp
	npm run dev

check:
	npm run check

# Builds the app, redacts synthetic PDFs in Chromium and checks the rendered output pixel by pixel
# (e2e/pdf-visual.spec.ts). The gallery is written even when a check fails.
pdf-visual: node_modules/.stamp
	npx playwright install chromium
	PLAYWRIGHT_HTML_OPEN=never npx playwright test e2e/pdf-visual.spec.ts --reporter=list,html; status=$$?; \
	  echo; echo "Gallery: file://$(CURDIR)/test-results/pdf-visual/index.html"; \
	  echo "Report:  npx playwright show-report"; exit $$status

$(VENV)/.stamp: eval/pyproject.toml
	$(PY) -m venv $(VENV)
	$(VENV)/bin/pip install --quiet -e "eval[dev]"
	touch $@

eval-test: $(VENV)/.stamp
	$(VENV)/bin/python -m pytest eval/tests

eval: eval-test
	$(VENV)/bin/python -m pii_eval run
	$(VENV)/bin/python -m pii_eval calibrate
	$(VENV)/bin/python -m pii_eval report

# Rules only: no model download, a few seconds.
eval-rules: eval-test
	$(VENV)/bin/python -m pii_eval run --rules-only --out eval/out

clean:
	rm -rf dist coverage playwright-report test-results $(VENV)

# Desktop app (desktop/README.md). Needs Rust and, on Linux, the WebKitGTK development packages.
desktop: node_modules/.stamp
	npx tauri build

desktop-dev: node_modules/.stamp
	npx tauri dev

# Copies the model into the app's data folder after checking its pinned hashes.
desktop-model:
	node scripts/desktop-model.mjs

# Downloads the same two files from the project's GitHub release (desktop/README.md), checks the
# pinned hashes and installs them. The only target here that downloads the ready-made model.
desktop-model-download:
	node scripts/desktop-model.mjs --download

# Downloads urchade/gliner_multi_pii-v1 at the pinned revision and quantizes it with the exact
# library versions that produced the pinned file, then installs it.
DESKTOP_VENV := desktop/.venv
DESKTOP_MODEL := eval/.model-cache/desktop
desktop-model-build:
	$(PY) -m venv $(DESKTOP_VENV)
	$(DESKTOP_VENV)/bin/pip install --quiet -r desktop/requirements-model.txt
	HF_HOME=$(CURDIR)/$(DESKTOP_MODEL)/hf $(DESKTOP_VENV)/bin/python -I -c "from huggingface_hub import snapshot_download; snapshot_download('urchade/gliner_multi_pii-v1', revision='1fcf13e85f4eef5394e1fcd406cf2ca9ea82351d', local_dir='$(DESKTOP_MODEL)/urchade__gliner_multi_pii-v1')"
	HF_HOME=$(CURDIR)/$(DESKTOP_MODEL)/hf $(DESKTOP_VENV)/bin/python -I eval/comparison/quantize_gliner.py $(DESKTOP_MODEL)/urchade__gliner_multi_pii-v1 $(DESKTOP_MODEL)/gliner-multi-pii-q8 8
	node scripts/desktop-model.mjs
