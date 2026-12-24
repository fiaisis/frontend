FROM --platform=$BUILDPLATFORM node:lts-alpine3.19@sha256:ec0c413b1d84f3f7f67ec986ba885930c57b5318d2eb3abc6960ee05d4f2eb28 AS assets
WORKDIR /app

COPY package.json yarn.lock .yarnrc.yml ./
COPY .yarn ./.yarn
RUN CYPRESS_INSTALL_BINARY=0 yarn install --immutable

COPY scripts/encode-image.mjs scripts/stage-help-images.mjs ./scripts/
COPY container/default.json ./container/default.json
COPY container/images ./container/images
RUN node scripts/stage-help-images.mjs container /optimised

FROM harbor.stfc.ac.uk/datagateway/scigateway:v4.1.1@sha256:f8072c9ea738a2e97d998d7b629d6998de949c15f18ccca0950f1388b2e7c71f

WORKDIR /usr/local/apache2/htdocs

USER root

# Brand the default tab title and load FIA's host page title handler.
RUN sed -i -e 's|<title>SciGateway</title>|<title>FIA</title><script defer src="/scigateway-page-title.js"></script>|' index.html

RUN printf '%s\n' '' 'AddType image/avif .avif' 'AddType image/webp .webp' \
    'SetEnvIfNoCase Request_URI "[.](avif|webp)$" no-gzip' >> /usr/local/apache2/conf/httpd.conf

USER www-data

COPY --chown=www-data:www-data container/settings.json ./settings.json
COPY --from=assets --chown=www-data:www-data /optimised/default.json ./res/default.json
COPY --from=assets --chown=www-data:www-data /optimised/images ./res/images
COPY --chown=www-data:www-data container/favicon.ico ./favicon.ico
COPY --chown=www-data:www-data container/scigateway-page-title.js ./scigateway-page-title.js

