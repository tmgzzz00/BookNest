#!/usr/bin/with-contenv bash
set -eu
# LSIO runs this before Calibre-Web starts. The read-only bundle lives in /booknest.
python3 /booknest/install.py
