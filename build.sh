#!/bin/bash
# Install yt-dlp
pip install yt-dlp --break-system-packages

# Install ffmpeg if not available
if ! command -v ffmpeg &> /dev/null; then
  apt-get install -y ffmpeg
fi

# Install node dependencies
npm install
