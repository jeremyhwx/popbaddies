# popbaddies studio — Setup Guide

Same process as mumsreminders. Takes about 15 minutes.

---

## Step 1 — Create a new GitHub repo

1. Go to github.com → New repository
2. Name it: `popbaddies`
3. Public, click Create

---

## Step 2 — Upload files via GitHub Desktop

1. In GitHub Desktop: File → Clone Repository → find `popbaddies`
2. Save to Desktop
3. Copy ALL files from the unzipped popbaddies folder into it
4. Commit → Push origin

---

## Step 3 — Deploy on Render

1. render.com → New + → Web Service
2. Connect your `popbaddies` repo
3. Fill in:
   - Name: popbaddies
   - Region: Singapore
   - Branch: main
   - Runtime: Node
   - Build Command: `npm install && apt-get install -y ffmpeg python3-pip && pip3 install yt-dlp --break-system-packages`
   - Start Command: `node server.js`
   - Instance Type: Free

No environment variables needed this time!

4. Click Create Web Service, wait for Live

---

## Step 4 — Use it

1. Open your Render URL
2. Paste an Instagram Reel or Twitter/X video URL
3. Type your caption
4. Choose top or bottom
5. Click Generate Video
6. Download the finished MP4
7. Upload to TikTok, pick your audio there

---

## Notes

- Works with public Instagram and Twitter/X videos
- Private accounts won't work
- Videos process in about 30-60 seconds depending on length
- Files auto-delete after 1 hour for privacy
- The free Render plan may take 30 seconds to wake up if unused
