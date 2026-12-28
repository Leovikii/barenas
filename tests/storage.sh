#!/bin/sh
export VM_SATA=1 VM_NVME=1
exec sh "$(dirname "$0")/guest.sh" storage "$@"
