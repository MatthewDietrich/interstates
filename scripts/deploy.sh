#!/usr/bin/env bash
# Uploads the built site in dist/ to an S3 bucket, with cache headers that suit
# each kind of file. Run after `npm run build`; needs the AWS CLI and credentials.
#
#   bash scripts/deploy.sh my-site-bucket [cloudfront-distribution-id]
#
# The order matters: new assets go up first and old ones are removed last, so a
# visitor mid-deploy never loads an index.html whose scripts aren't there yet.
set -euo pipefail

bucket="${1:?usage: deploy.sh BUCKET [CLOUDFRONT_DISTRIBUTION_ID]}"
distribution="${2:-}"
cd "$(dirname "$0")/../dist"

# Vite gives everything in assets/ a content hash in its name, so it can be
# cached for good.
aws s3 sync assets "s3://$bucket/assets" \
  --cache-control "public,max-age=31536000,immutable"

# The data files keep their names between builds, so browsers check for a new
# copy each time. S3 would serve .geojson as binary, which CloudFront won't
# compress, so they go up as JSON.
aws s3 sync data "s3://$bucket/data" --delete \
  --cache-control "no-cache" --content-type "application/json"

# Any other top-level files (favicons and the like), then index.html last.
aws s3 sync . "s3://$bucket" \
  --exclude "assets/*" --exclude "data/*" --exclude "index.html" \
  --cache-control "no-cache"
aws s3 cp index.html "s3://$bucket/index.html" \
  --cache-control "no-cache" --content-type "text/html; charset=utf-8"

# Now nothing refers to the previous build's assets, so remove them.
aws s3 sync assets "s3://$bucket/assets" --delete \
  --cache-control "public,max-age=31536000,immutable"

if [ -n "$distribution" ]; then
  aws cloudfront create-invalidation --distribution-id "$distribution" \
    --paths "/index.html" "/" "/data/*" > /dev/null
  echo "Invalidated CloudFront distribution $distribution."
fi
echo "Deployed to s3://$bucket."
