# Video Snap

Chrome extension that adds a 📸 button to videos. Click it to save the current frame as an image.

## Install
1. Open `chrome://extensions`
2. Turn on **Developer mode** (top right)
3. Click **Load unpacked** and pick this `video-snap` folder
4. Pin it from the puzzle-piece menu so the on/off popup is easy to reach

## Use
- **YouTube:** a camera icon appears in the player's bottom-right controls (next to settings/fullscreen). Works in fullscreen too.
- **Other sites:** hover a video and a round camera button appears in its top-right corner.
- **Shortcut:** `Alt+Shift+S` snaps the video that's playing (change it at `chrome://extensions/shortcuts`).
- Click the extension icon to turn the button **on/off**, set the folder name, pick PNG/JPG, or click **Change folder…**: the next snap opens Save As once, and every snap after that saves there automatically as 1.png, 2.png, 3.png…

Files go to `Downloads/VideoSnaps/` named like `Video title @ 3m25s (20261201-143012).png`, at the video's full resolution.

Note: browsers only let extensions auto-save inside Downloads (subfolders are fine). If Save As keeps opening every time, turn off "Ask where to save each file before downloading" in the browser's Downloads settings.
