# syntax=docker/dockerfile:1
FROM golang:1.24-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY main.go guard.go ./
RUN CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o /out/shiru-turn .

FROM scratch
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
COPY --from=build /out/shiru-turn /shiru-turn
USER 65532:65532
ENV GOMAXPROCS=1 \
    TURN_MAX_PROCS=1 \
    TURN_MEM_LIMIT_MB=128 \
    TURN_PORT=3478 \
    TURN_MIN_PORT=49152 \
    TURN_MAX_PORT=50152 \
    TURN_MAX_MBPS=40 \
    TURN_MAX_ALLOCS=64 \
    TURN_REALM=watch.anithing.moe
ENTRYPOINT ["/shiru-turn"]
