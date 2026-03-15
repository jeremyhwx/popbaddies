const express = require('express');
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const Groq = require('groq-sdk');

const app = express();
app.use(express.json());
app.use(express.static('public'));

const GROQ_API_KEY = process.env.GROQ_API_KEY;
const groq = new Groq({ apiKey: GROQ_API_KEY });

const TMP_DIR = path.join(__dirname, 'tmp');
if (!fs.existsSync(TMP_DIR)) fs.mkdirSync(TMP_DIR);

function ensureYtDlp() {
  try {
    execSync('yt-dlp --version', { stdio: 'pipe' });
    console.log('yt-dlp ready');
  } catch {
    try {
      execSync('pip install yt-dlp --break-system-packages -q', { stdio: 'pipe' });
      console.log('yt-dlp installed');
    } catch(e) { console.error('yt-dlp install failed:', e.message); }
  }
}

ensureYtDlp();

setInterval(() => {
  try {
    const files = fs.readdirSync(TMP_DIR);
    files.forEach(f => {
      const fp = path.join(TMP_DIR, f);
      if (Date.now() - fs.statSync(fp).mtimeMs > 3600000) fs.unlinkSync(fp);
    });
  } catch(e) {}
}, 3600000);

// Generate ragebait captions via Groq
app.post('/api/captions', async (req, res) => {
  const { tweetText } = req.body;
  if (!GROQ_API_KEY) return res.status(500).json({ error: 'No Groq API key configured' });
  try {
    const completion = await groq.chat.completions.create({
      messages: [{
        role: 'user',
        content: `You are a viral TikTok content creator for @popbaddies, a pop culture account with 1M likes known for ragebait captions that make people argue in comments.

Tweet/post context: "${tweetText || 'Celebrity video'}"

Generate 5 short punchy ragebait TikTok overlay captions. Rules:
- Max 12 words each
- Provocative and opinionated — make people want to argue
- Mix defending the celeb, controversial comparisons, unpopular opinions
- 1 emoji max per caption
- Think Grammy snubs, cultural impact, who deserves more credit
- No hashtags

Return ONLY a JSON array of 5 strings, nothing else:
["caption 1", "caption 2", "caption 3", "caption 4", "caption 5"]`
      }],
      model: 'llama-3.3-70b-versatile',
      temperature: 0.9,
      max_tokens: 300,
    });
    const raw = completion.choices[0].message.content.trim();
    const match = raw.match(/\[[\s\S]*\]/);
    if (!match) throw new Error('Parse error');
    res.json({ captions: JSON.parse(match[0]) });
  } catch(e) {
    res.status(500).json({ error: 'Caption generation failed: ' + e.message });
  }
});

// Download video from URL
app.post('/api/download', (req, res) => {
  const { url } = req.body;
  if (!url) return res.status(400).json({ error: 'No URL provided' });
  const id = Date.now().toString();
  const outputPath = path.join(TMP_DIR, `${id}_raw.mp4`);
  try {
    execSync(
      `yt-dlp -f "bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best" --merge-output-format mp4 -o "${outputPath}" "${url}"`,
      { timeout: 60000, stdio: 'pipe' }
    );
    if (!fs.existsSync(outputPath)) throw new Error('File not created');
    res.json({ id });
  } catch(e) {
    res.status(500).json({ error: 'Download failed. Make sure the URL is a public Twitter/Instagram post.' });
  }
});

// Process video - add caption overlay + crop to 9:16
app.post('/api/process', (req, res) => {
  const { id, caption, position } = req.body;
  if (!id || !caption) return res.status(400).json({ error: 'Missing id or caption' });
  const inputPath = path.join(TMP_DIR, `${id}_raw.mp4`);
  const outputPath = path.join(TMP_DIR, `${id}_final.mp4`);
  if (!fs.existsSync(inputPath)) return res.status(404).json({ error: 'Video not found' });

  try {
    const escaped = caption
      .replace(/\\/g, '\\\\')
      .replace(/'/g, '\u2019')
      .replace(/:/g, '\\:')
      .replace(/\[/g, '\\[')
      .replace(/\]/g, '\\]');

    const yPos = position === 'bottom' ? 'h-th-80' : '60';

    const cmd = `ffmpeg -i "${inputPath}" -vf "scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:black,drawtext=text='${escaped}':fontsize=70:fontcolor=white:bordercolor=black:borderw=6:x=(w-tw)/2:y=${yPos}:font=Arial:line_spacing=8" -c:a copy -y "${outputPath}"`;

    execSync(cmd, { timeout: 120000, stdio: 'pipe' });
    if (!fs.existsSync(outputPath)) throw new Error('Output not created');
    res.json({ id });
  } catch(e) {
    res.status(500).json({ error: 'Processing failed: ' + e.message });
  }
});

// Serve final video for download
app.get('/api/video/:id', (req, res) => {
  const fp = path.join(TMP_DIR, `${req.params.id}_final.mp4`);
  if (!fs.existsSync(fp)) return res.status(404).json({ error: 'Video not found' });
  res.download(fp, 'popbaddies.mp4');
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`PopBaddies Studio on port ${PORT}`));
