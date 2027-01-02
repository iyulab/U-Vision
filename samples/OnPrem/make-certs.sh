#!/bin/sh
# Private CA + a server certificate for the proxy, written to ./certs/ (needs only Docker — no host openssl).
#   sh make-certs.sh vision.factory.local            # extra names / addresses: sh make-certs.sh <host> <ip-or-name> ...
# Install certs/ca.crt as a trusted root on every tablet (the CA is the only file that leaves this server).
# Keep certs/ca.key private; certs/server.key stays on this server.
set -eu
[ "$#" -ge 1 ] || { echo "usage: sh make-certs.sh <host-name> [more names or IPs...]" >&2; exit 64; }
HOST=$1
mkdir -p certs
# Docker needs the host path in its own form: on Git Bash for Windows `pwd -W` is C:/..., elsewhere plain `pwd`.
HERE=$(pwd -W 2>/dev/null || pwd)
export MSYS_NO_PATHCONV=1
SAN="DNS:$HOST,DNS:localhost,IP:127.0.0.1"
shift
for extra in "$@"; do
  case "$extra" in
    *[!0-9.]*) SAN="$SAN,DNS:$extra" ;;
    *)         SAN="$SAN,IP:$extra" ;;
  esac
done
docker run --rm -v "$HERE/certs:/certs" -e HOST="$HOST" -e SAN="$SAN" --entrypoint sh alpine/openssl -c '
  set -eu
  cd /certs
  if [ ! -f ca.key ] || [ ! -f ca.crt ]; then   # one without the other is a run that was cut off
    openssl req -x509 -newkey rsa:3072 -nodes -keyout ca.key -out ca.crt -days 3650 -subj "/CN=U-Vision site CA" \
      -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign"
  fi
  openssl req -newkey rsa:2048 -nodes -keyout server.key -out server.csr -subj "/CN=$HOST"
  printf "subjectAltName=%s\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n" "$SAN" > server.ext
  openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -out server.crt -days 825 -extfile server.ext
  cat ca.crt >> server.crt   # the proxy sends the chain (server + CA), so clients that already trust the CA verify it directly
  rm -f server.csr server.ext
  chmod 644 ca.crt server.crt; chmod 600 server.key ca.key
'
echo "certs/ca.crt (install on tablets) · certs/server.crt + server.key (proxy) written for: $SAN"
