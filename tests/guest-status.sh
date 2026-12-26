#!/bin/sh
set -eu
work=$2
qemu-img dd -f qcow2 if="$1" of="$work/table.img" bs=512 count=2048
truncate -s "$(qemu-img info --output=json "$1" | python3 -c 'import json,sys;print(json.load(sys.stdin)["virtual-size"])')" "$work/table.img"
offset=$(sfdisk -J "$work/table.img" 2>/dev/null | python3 -c 'import json,sys;print(max(json.load(sys.stdin)["partitiontable"]["partitions"],key=lambda p:p["size"])["start"]*512)')
qemu-img convert --image-opts "driver=raw,offset=$offset,file.driver=qcow2,file.file.driver=file,file.file.filename=$1" -O raw "$work/partition.img"
cd "$work"
debugfs -R 'dump /var/lib/dpkg/status guest.status' partition.img
test -s guest.status
