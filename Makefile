PACKAGES := services/host services/executor services/gateway libs/protocol

.PHONY: check

check:
	uv run ruff format --check services libs
	uv run ruff check services libs
	@for package in $(PACKAGES); do (cd $$package && uv run mypy src) || exit 1; done
