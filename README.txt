Three at the Table: installable web app
========================================

Three board games for three players round one tablet: Chinese Checkers,
Penguin Tile Grab and Hex Reversi. Rules run in WebAssembly, boards are
drawn with WebGPU.

Put it online
-------------
Upload everything in this folder, keeping the layout, to any static host
that serves HTTPS. Installing and offline play need HTTPS (or localhost).

  GitHub Pages     push the files to a repository, then Settings > Pages >
                   deploy from the branch
  Netlify          drag the folder onto app.netlify.com/drop
  Cloudflare Pages create a project and upload the folder

All paths are relative, so a sub-folder address works.

Try it on your own computer first
---------------------------------
  cd this-folder
  python3 -m http.server 8080
then open http://localhost:8080

Install on the tablet
---------------------
  Android (Chrome)  open the address, then tap "Install app" on the menu
                    screen, or browser menu > Install app
  iPad (Safari)     open the address, tap Share, then Add to Home Screen

Installing is optional. The same address keeps working as a web page.

Offline
-------
After one visit online the game is saved on the device and opens without
a connection. The two display fonts come from Google Fonts and are saved
on that first visit too; until then the game uses the tablet's own fonts.

Uploading a new version
-----------------------
The page itself is checked online on each launch, so a new index.html
shows up the next time the app opens with a connection. If you change
icons or the manifest, raise the version in the first line of code in
sw.js (three-at-the-table-v1 to v2).

Files
-----
  index.html            the whole game, with the wasm module embedded
  manifest.webmanifest  app name, colours, icons, full-screen display
  sw.js                 offline cache
  icons/                app icons
