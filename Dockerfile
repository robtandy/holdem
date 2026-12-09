FROM nginx:1.27-alpine

COPY nginx.conf /etc/nginx/conf.d/default.conf

COPY index.html styles.css poker.js game.js bots.js audio.js app.js \
     manifest.webmanifest sw.js icon.svg icon-180.png icon-192.png icon-512.png \
     /usr/share/nginx/html/

COPY fonts/ /usr/share/nginx/html/fonts/
COPY dist/ /usr/share/nginx/html/dist/

EXPOSE 80
