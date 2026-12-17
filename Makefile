.PHONY: build run

PORT ?= 8080

build:
	docker build -t yoto-playlist-studio .

run:
	@set -e; \
	containers=$$(docker ps --filter "publish=$(PORT)" --format '{{.ID}}'); \
	for container in $$containers; do \
		image=$$(docker inspect --format '{{.Config.Image}}' "$$container"); \
		case "$$image" in \
			yoto-playlist-studio|yoto-playlist-studio:latest) docker stop "$$container" ;; \
		esac; \
	done
	docker run --rm -p $(PORT):80 yoto-playlist-studio
