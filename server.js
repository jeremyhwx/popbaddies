const express = require('express');
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');
const Groq = require('groq-sdk');

const app = express();
app.use(express.json());
app.use(express.static('public'));

const UPLOADS_DIR = path.join(__dirname, 'uploads');
const OUTPUTS_DIR = path.join(__dirname, 'outputs');
[UPLOADS_DIR, OUTPUTS_DIR].forEach(d => { if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true }); });

const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

function ensureDeps() {
  try { execSync('ffmpeg -version', { stdio: 'pipe' }); console.log('ffmpeg ready'); }
  catch { try { execSync('apt-get install -y ffmpeg', { stdio: 'pipe' }); } catch(e) { console.error('ffmpeg failed'); } }
  try { execSync('yt-dlp --version', { stdio: 'pipe' }); console.log('yt-dlp ready'); }
  catch { try { execSync('pip install yt-dlp --break-system-packages -q', { stdio: 'pipe' }); console.log('yt-dlp installed'); } catch(e) { console.error('yt-dlp failed'); } }
}
ensureDeps();

setInterval(() => {
  [UPLOADS_DIR, OUTPUTS_DIR].forEach(dir => {
    try { fs.readdirSync(dir).forEach(f => {
      const fp = path.join(dir, f);
      if (Date.now() - fs.statSync(fp).mtimeMs > 7200000) fs.unlinkSync(fp);
    }); } catch {}
  });
}, 3600000);

// Fetch a URL and return body as string
function fetchText(url) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https') ? https : http;
    const req = mod.get(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      }
    }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        return resolve(fetchText(res.headers.location));
      }
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => resolve(data));
    });
    req.on('error', reject);
    req.setTimeout(20000, () => { req.destroy(); reject(new Error('Timeout fetching ' + url)); });
  });
}

// Download binary file from URL to disk
function downloadFile(url, destPath) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https') ? https : http;
    const file = fs.createWriteStream(destPath);
    const req = mod.get(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
        'Referer': 'https://twitsave.com/',
        'Accept': '*/*',
      }
    }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        file.close();
        fs.unlink(destPath, () => {});
        return resolve(downloadFile(res.headers.location, destPath));
      }
      res.pipe(file);
      file.on('finish', () => { file.close(); resolve(); });
      file.on('error', err => { fs.unlink(destPath, () => {}); reject(err); });
    });
    req.on('error', err => { fs.unlink(destPath, () => {}); reject(err); });
    req.setTimeout(60000, () => { req.destroy(); reject(new Error('Download timeout')); });
  });
}

// Download tweet video via twitsave
async function downloadViaTwitsave(tweetUrl, outputPath) {
  const cleanUrl = tweetUrl.split('?')[0];
  console.log('Fetching twitsave for:', cleanUrl);

  const apiUrl = `https://twitsave.com/info?url=${encodeURIComponent(cleanUrl)}`;
  const html = await fetchText(apiUrl);

  console.log('twitsave response length:', html.length);
  console.log('twitsave snippet:', html.substring(0, 300));

  // Try multiple extraction patterns
  const videoUrls = new Set();

  // Pattern 1: video.twimg.com mp4 links
  const p1 = /https:\/\/video\.twimg\.com\/[^"'\s<>]+\.mp4[^"'\s<>]*/g;
  (html.match(p1) || []).forEach(u => videoUrls.add(u));

  // Pattern 2: href with mp4
  const p2 = /href=["'](https?:\/\/[^"']+\.mp4[^"']*)/g;
  let m;
  while ((m = p2.exec(html)) !== null) videoUrls.add(m[1]);

  // Pattern 3: data-url attribute
  const p3 = /data-url=["'](https?:\/\/[^"']+)/g;
  while ((m = p3.exec(html)) !== null) videoUrls.add(m[1]);

  // Pattern 4: any twimg.com video link
  const p4 = /https:\/\/video\.twimg\.com\/[^\s"'<>]+/g;
  (html.match(p4) || []).forEach(u => videoUrls.add(u.split('"')[0].split("'")[0]));

  // Pattern 5: downloadUrl or download_url in JSON
  const p5 = /"(?:downloadUrl|download_url|url)"\s*:\s*"(https?:\/\/[^"]+\.mp4[^"]*)"/g;
  while ((m = p5.exec(html)) !== null) videoUrls.add(m[1].replace(/\\u0026/g, '&'));

  const matches = [...videoUrls].filter(u => u.includes('mp4') || u.includes('twimg'));
  console.log('Found video URLs:', matches.length, matches.map(u => u.substring(0, 60)));

  if (!matches.length) {
    console.log('Full twitsave HTML for debugging:', html.substring(0, 2000));
    throw new Error('No video found via twitsave. The tweet may not contain a video, or may be private.');
  }

  // Pick highest quality
  const best = matches.sort((a, b) => {
    const getRes = u => parseInt(u.match(/(\d{3,4})x(\d{3,4})/)?.[1] || '0');
    return getRes(b) - getRes(a);
  })[0];

  console.log('Downloading best:', best.substring(0, 100));
  await downloadFile(best, outputPath);

  const size = fs.existsSync(outputPath) ? fs.statSync(outputPath).size : 0;
  console.log('Downloaded file size:', size, 'bytes');
  if (size < 10000) throw new Error(`Downloaded file too small (${size} bytes). Video may be unavailable.`);
}

// --- API: Generate captions ---
app.post('/api/captions', async (req, res) => {
  const { context } = req.body;
  try {
    const completion = await groq.chat.completions.create({
      model: 'llama-3.3-70b-versatile',
      messages: [
        {
          role: 'system',
          content: `You run @popbaddies, a viral TikTok pop culture drama account with 1M likes. You specialise in short ragebait captions (max 10 words) that spark massive debate. Your audience loves drama about music artists especially black artists like Nicki Minaj, Cardi B, Beyonce, SZA, Doja Cat, Rihanna, Megan Thee Stallion etc. Captions are punchy, opinionated, deliberately controversial. Examples: "Nicki Minaj deserves the Super Bowl, not Kendrick", "Beyoncé has never made a bad album. Name one.", "Cardi B outsold everyone and y'all stay quiet". Generate exactly 5 ragebait captions. Return ONLY a JSON array of 5 strings, nothing else.`
        },
        { role: 'user', content: `Generate 5 ragebait captions for: ${context || 'celebrity pop culture video'}` }
      ],
      max_tokens: 300,
      temperature: 0.9,
    });
    const raw = completion.choices[0].message.content.trim();
    let captions;
    try { captions = JSON.parse(raw.match(/\[[\s\S]*\]/)[0]); }
    catch { captions = raw.split('\n').filter(l => l.trim().length > 3).slice(0, 5).map(l => l.replace(/^[\d\.\-\*\"]+\s*/, '').replace(/["]/g, '')); }
    res.json({ captions });
  } catch(err) {
    res.status(500).json({ error: 'Caption generation failed: ' + err.message });
  }
});

// --- API: Download + process video ---
app.post('/api/process', (req, res) => {
  const { url, caption, position, context } = req.body;
  if (!url || !caption) return res.status(400).json({ error: 'URL and caption required' });

  const id = Date.now().toString();
  const rawPath = path.join(UPLOADS_DIR, `${id}_raw.mp4`);
  const outPath = path.join(OUTPUTS_DIR, `${id}_final.mp4`);
  const statusPath = path.join(OUTPUTS_DIR, `${id}_status.json`);

  fs.writeFileSync(statusPath, JSON.stringify({ status: 'processing' }));
  res.json({ id });

  (async () => {
    try {
      // Download
      await downloadViaTwitsave(url, rawPath);
      console.log(`[${id}] Download complete, adding overlay...`);

      // Build caption overlay
      const yPos = position === 'bottom' ? 'h*0.80' : 'h*0.07';
      const safe = caption.replace(/'/g, '\u2019').replace(/\\/g, '/').replace(/:/g, ' ').replace(/"/g, '\\"');
      const words = safe.split(' ');
      let line1 = safe, line2 = '';
      if (words.length > 5) {
        const mid = Math.ceil(words.length / 2);
        line1 = words.slice(0, mid).join(' ');
        line2 = words.slice(mid).join(' ');
      }

      const dt = (text, y) => `drawtext=text='${text}':fontsize=68:fontcolor=white:font=Arial:fontweight=bold:x=(w-text_w)/2:y=${y}:shadowcolor=black:shadowx=3:shadowy=3:box=1:boxcolor=black@0.5:boxborderw=16`;
      const textFilter = line2 ? `${dt(line1, yPos)},${dt(line2, yPos + '+85')}` : dt(line1, yPos);

      execSync(
        `ffmpeg -i "${rawPath}" -vf "scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:black,${textFilter}" -c:v libx264 -preset fast -crf 23 -c:a aac -b:a 128k -movflags +faststart "${outPath}" -y`,
        { timeout: 180000, stdio: 'pipe' }
      );

      try { fs.unlinkSync(rawPath); } catch {}
      if (!fs.existsSync(outPath)) throw new Error('FFmpeg output not created');
      fs.writeFileSync(statusPath, JSON.stringify({ status: 'done' }));
      console.log(`[${id}] Done!`);
    } catch(err) {
      console.error(`[${id}] Error:`, err.message);
      try { fs.unlinkSync(rawPath); } catch {}
      fs.writeFileSync(statusPath, JSON.stringify({ status: 'error', error: err.message }));
    }
  })();
});

// --- API: Poll status ---
app.get('/api/status/:id', (req, res) => {
  const statusPath = path.join(OUTPUTS_DIR, `${req.params.id}_status.json`);
  if (!fs.existsSync(statusPath)) return res.json({ status: 'processing' });
  res.json(JSON.parse(fs.readFileSync(statusPath, 'utf8')));
});

// --- API: Download final video ---
app.get('/api/video/:id', (req, res) => {
  const fp = path.join(OUTPUTS_DIR, `${req.params.id}_final.mp4`);
  if (!fs.existsSync(fp)) return res.status(404).json({ error: 'Video not found' });
  res.download(fp, 'popbaddies.mp4');
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`PopBaddies Studio on port ${PORT}`));
