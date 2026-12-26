package docker

import "embed"

//go:embed */compose.yml qbittorrent/qBittorrent.conf qbittorrent/categories.json
var Files embed.FS
