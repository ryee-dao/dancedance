# DanceDance

A personal follow-along dance game. Pick a song and an animated coach dances to it on the beat, so you can copy the moves. There's no camera and no scoring.

It comes in two forms that share the same code:

- a **website**: <https://ryee-dao.github.io/dancedance/> (hosted free on GitHub Pages, repository [ryee-dao/dancedance](https://github.com/ryee-dao/dancedance));
- an **Android TV app**, made for an Epson projector and a remote control.

Contents:

1. [Playing](#playing)
2. [How the beat is found](#how-the-beat-is-found)
3. [Helper app for computers](#helper-app-for-computers)
4. [Android TV app](#android-tv-app)
5. [Owner's guide](#owners-guide)
6. [How the dances are made](#how-the-dances-are-made)
7. [Development](#development)
8. [Limits and a note on YouTube's terms](#limits-and-a-note-on-youtubes-terms)

## Playing

### Quick start

1. Open <https://ryee-dao.github.io/dancedance/>.
2. Pick a song. The **Starter pack** has 97 songs ready to go, or press **Shuffle**.
3. In **Choose your level**, pick **1 Player** or **2 Players**, then a level:
   - **Chill**: gentle steps, no jumps.
   - **Cardio**: keeps you moving.
   - **Sweaty**: big moves, full out.
4. Dance along. The app remembers your last level and number of players.

Keyboard and remote: arrows move, Enter or OK chooses, Back or Escape goes back.

### Link your YouTube playlist

1. Press **Link playlist** on the home screen.
2. Paste the playlist's link. It looks like `https://www.youtube.com/playlist?list=…`.
3. The playlist must be **Public** or **Unlisted**. A Private playlist can't be read without signing in. To change it in YouTube, open the playlist, tap the privacy setting and choose **Unlisted**.

The link is saved in your browser. The playlist is read again every time you open the app, so songs you add to it on your phone show up next time, straight away. Its songs appear under **My playlist**.

### Add a single song

1. Press **Add a song** on the home screen (website only; on the TV, use your phone, see [below](#find-a-song-from-your-phone)).
2. Type a song or artist, pick the right one from the list and press **Add song**.
3. The song shows under **My added songs** with a progress bar: what the cloud job is doing ("Finding the song and working out its beats", "Putting it on the site"), a percentage and a cautious time left ("about 5 min left", "any moment now"; "taking longer than usual" if it overruns). It usually takes 3–5 minutes (about 2¼ minutes for the job itself; longer when it waits behind another job or adds several songs at once). A job waiting behind another says so instead of counting. It reaches 100% only when the song is on the site, and then it appears as a tile. The TV app sees it too. If the job fails, or the beat map is made but the site doesn't update, the card says so.
4. **Is adding songs working?** The top of the **Add a song** screen lists anything wrong with song adding, and **Options → Songs** shows every check: the relay (reachable, up to date), the last song job, the last site update, whether YouTube is blocking the cloud job, and whether a song that was added isn't on the site yet. Each problem comes with what to do. It checks when the screen opens; **Check again** asks again. It reads public data only (the site's own files, the repository's copies on GitHub, and the run status from the relay or, failing that, from GitHub, which allows a browser only a few such questions an hour, so answers are reused for a few minutes and "couldn't check" is shown instead of an error).

A GitHub job finds the right YouTube video and lists the song as soon as it has found it. You can play it right away, even if it has no beat map yet: the tile then says **Learning the beat** instead of a tempo, and the beat is found as described in [How the beat is found](#how-the-beat-is-found).

How the video is picked, with no human or AI in the loop: the job searches YouTube for "artist title lyrics" and "artist title official audio", keeps only uploads between 1 second shorter and 6 seconds longer than the song's official length, and drops live versions, remixes, covers, sped-up or slowed versions, karaoke, instrumentals, "1 hour" loops, extended or radio edits, reactions and other artists' songs. It prefers an official lyric video or official audio from the artist's own channel, then the most-watched lyric video (at least 300,000 views), then the artist's official "Topic" track. It skips videos that can't be embedded. If nothing fits, it uses the official music video. If there's no usable video at all, the app says so.

Good to know:

- Songs must be in Apple's or Deezer's music catalogue (the search asks both for the official title and length; only the search text is sent), be on YouTube, and be at most 15 minutes long. Apple's public search lists only the clean versions of explicit songs, so Deezer fills in explicit songs and their real titles. When the clean and explicit versions differ in length, both are listed.
- **The right video wasn't found?** A song the job couldn't find gets a field for a YouTube link (website only). Paste the link from YouTube's Share button (a watch, youtu.be, Shorts or YouTube Music link, or just the video ID) and press **Use this video**. The job checks it with the same rules as its own search: the title names the song and the artist, no version the song isn't (karaoke, cover, live, sped up and so on), and a length between 3 seconds shorter and 6 seconds longer than the official one (up to a minute longer for the artist's own music video). If it passes, the song is added with that video. If not, the card says why ("This video is 5:14 but the song is 4:31.") and offers **Use it anyway**, which adds it regardless. A video that can never play in the app is refused either way, with the reason: removed or private, not allowed on other sites, a live stream or premiere, or shorter than 20 seconds or longer than 15 minutes. Then paste a different link. If YouTube holds back the download, the song is listed and its beat map follows later, as for a song the job found; the retries keep your video. This needs relay version 3 (the card says when the relay must be redeployed).
- If you add several songs quickly, GitHub may drop some waiting requests. The app re-sends the ones it is still waiting for, and after 15 minutes offers **Send again**.
- If someone else adds a song at about the same time, GitHub can drop your waiting request for theirs (it keeps only one waiting). When the app sees that a request was dropped, or the job failed or finished without adding the song and without saying why, the card says so and the app sends the song again by itself, with the same video if you pasted a link, a few minutes later. It does this up to 3 times per song, only while the page is open and in view, and stops at the relay's daily limit; after that the card offers **Send again**. A song the job answered for ("couldn't find", "doesn't look like the song", "tries again by itself") is never sent again on its own.
- **Only on this device.** Tick **Only on this device: don’t add it to the shared song list** before you pick a song (the box stays as you left it). Adding works the same way and takes as long, but the song is never put on the site’s shared song list: it shows under **My added songs** in this browser only, and no other device or person sees it in the app. Retries, **Send again**, a pasted link and **Use it anyway** keep it that way. To get the song to the browser, the cloud job writes a short note in `songs-status.json` under a random code only this browser knows, with the video ID and whether its beat map is ready, but no artist or title; the note is deleted after 30 days. Not secret, though: the repository is public, so someone looking there can still find the beat map file (named by the YouTube video ID) and the job’s run, whose log shows the song you asked for. If someone else later adds the same song normally, it becomes a normal shared song. It needs relay version 4 (the app says when the relay must be redeployed). If YouTube blocks the job before it finds the video, this browser sends the song again by itself (a few times), since the job can’t retry a song it isn’t allowed to name.
- **Free songs, then a passphrase.** If the site’s owner has set a passphrase on the relay, each person can add 3 songs without it (songs added only on this device count too). The **Add a song** screen says how many are left. After that, the app asks for the passphrase before sending, with a note to ask the site’s owner for it; once typed it is remembered in this browser and the song you were adding is sent. Sending the same song again (a retry, **Send again**, a pasted link, **Use it anyway**) doesn’t use up another one. The relay keeps the count, by a scrambled form of your network address (never the address itself), so clearing the browser doesn’t reset it, but a different network (or a phone on mobile data) gets its own 3. Copies of this project that use a GitHub token instead of a relay have no limit.
- **Removing** an added song (choose it, then **Remove from My added songs**) hides it on that device only. A song added only on this device is really removed.
- **Delete for everyone** (website, songs on the shared list): choose the song, then **Delete for everyone…**, type the delete passphrase the site’s owner gave you and confirm. The song goes from this device at once and from everyone’s song list within a few minutes; its beat map is deleted too, unless the starter pack or the owner’s playlist uses the same video. Starter-pack and playlist songs can’t be deleted. The passphrase is remembered in this browser after it worked. Anyone can add the song again later. The repository’s history still has it (see [The Cloudflare relay](#the-cloudflare-relay)).
- The site is cached for a few minutes, so a song can take a little longer than the job itself to appear.

On this site you don't need to set anything up to add songs: the address of the "relay" that starts the job is built in. (Copies of this project without a relay ask you to connect to GitHub first; see [Relay or token](#the-cloudflare-relay).)

### Your own MP3s

Drag an MP3 or M4A file onto the page. It's analysed on your device in a few seconds and played directly, with no YouTube involved.

### Options

The **Options** button on the home screen has:

| Section | What it does |
| --- | --- |
| **Coach** | The coach's look: **Classic**, **Human** or **Sticker**, each with a moving preview. Every look has a **Female** and a **Male** version: pick which one dances in single player (Female, the original figures, is the default). |
| **Routine** | **Same every time** (the default) gives a song the same routine on every play, so you can learn it. **New every time** makes a different routine each play; the chorus combo stays the same. |
| **Audio offset** | Moves the coach earlier or later (see below). |
| **Songs without a beat map** | Website only. **Ask first** (explain, then ask), **Microphone** (listen straight away) or **Off** (no live listening). See [How the beat is found](#how-the-beat-is-found). |
| **Helper app** | Website on a computer. Shows whether the [helper app](#helper-app-for-computers) is running, with **Get the helper** and **Check again**. |
| **Songs** | **Link playlist** or **Change playlist**. On the website, also how songs are added (on this site: "Songs are added through your relay"). **Is adding songs working?** lists the song-adding checks (see [Add a single song](#add-a-single-song)). |
| **App update** | TV app only. The installed version and **Up to date**, **Update available: 0.6.0** with an **Update** button, or **Couldn't check (reason)** with **Retry**. See [Updating the TV app](#updating-the-tv-app). |

Everything applies as soon as you choose it.

### Audio offset

If the coach looks early or late, adjust the audio offset. This is common with Bluetooth speakers, which add a delay. Press Left or Right during a song (10 ms per step, up to ±500 ms), or use **−10 ms**, **+10 ms** and **Reset** under **Options → Audio offset**. A positive offset makes the coach move later. The setting is remembered.

### Two players

Choose **2 Players** in **Choose your level**. Two coaches dance side by side, as a pair: the female and the male version of the look chosen in **Options** (player 1 is the version chosen there, player 2 the other). Sometimes they do the same move, sometimes mirrored, one after the other, call and answer, or partner moves such as high fives, pat-a-cake, a do-si-do or an elbow swing (turned toward each other, right elbows hooked, skipping round the shared centre). The level rules still apply (Chill has no jumps or crossing over). The choice is remembered until you switch back to **1 Player**.

## How the beat is found

The coach needs to know where the beats are in each song. That information is a small file called a **beat map**. Songs with a beat map are in sync from the first second.

The 97 starter songs already have beat maps, stored with the site. For other songs, a beat map is normally made by a GitHub job that downloads the song and analyses it. **However, YouTube blocks GitHub's servers** ("Sign in to confirm you're not a bot"), so for now the cloud job usually can't download new songs. DanceDance works around this in several layers:

1. **Songs are listed straight away.** Finding the right video doesn't need a download, so added songs and playlist songs can be played before they have a beat map. The tile says **Learning the beat**.
2. **Listening while you play.** For a song without a beat map, the app listens while the song plays. The coach grooves gently for about 10 seconds until it locks onto the tempo, then dances. What it learns is saved on that device, so the next play is in sync from the start.
   - **Share this tab** (Chrome and Edge on a computer, offered first when **Songs without a beat map** is set to **Ask first**): the browser lets the app hear the tab's own audio. When the browser asks what to share, pick this tab and keep "Also share tab audio" on. This is as accurate as a cloud beat map.
   - **Microphone** (any browser): the app hears the song through your mic. A noisy room makes it less accurate. The sound is analysed on your device and never recorded or sent anywhere.
3. **The first full listen in Chrome or Edge saves the beat for everyone.** If a song plays to the end with tab audio (covering at least 85% of it, in practice from the start without skipping) and the beat stayed locked, the app sends the finished beat map (about 10 KB of timings and per-bar loudness readings, no sound) to the relay and says "Saved this song's beat for everyone." A short GitHub job checks it and publishes it, usually within a few minutes. Microphone results are never sent. If sending fails, the app tries again next time it opens. On Safari, Firefox, phones and tablets the app explains that the song will sync perfectly once someone has played it in Chrome or Edge on a computer, and offers the microphone.
4. **The helper app** (optional, Mac or Windows): downloads the song on your own computer, whose home connection usually isn't blocked, and finds the beat before the song starts. That map is shared for everyone too. See [Helper app](#helper-app-for-computers).
5. **The Android TV app** downloads the song on the projector and finds the beat there. See [Android TV app](#android-tv-app). (These maps stay on the TV.)
6. **The owner's Mac** can make all pending beat maps in one go with `npm run beatmaps:local`. See [Making beat maps on your own computer](#making-beat-maps-on-your-own-computer).
7. **Optional: cookies from a spare YouTube account** let the cloud job download again. See [When a job goes red](#when-a-job-goes-red).

Rules for shared maps: the song must be in the starter pack, the added songs or the playlist; the map must look like a real song's beat map (one steady tempo between 60 and 220 BPM that matches the beats, covering the song). A map made by the cloud job from a download is never replaced. A map made by listening is replaced by one made from a downloaded copy (helper or local tool), and a later listening map only replaces an earlier one if it covers clearly more of the song. If a shared map is ever wrong, delete `public/beatmaps/<videoId>.json` in the repository; the song goes back to listening.

How good are listening maps? Starter songs played start to end with tab sharing gave the same tempo as the cloud map, with 94–98% of beats within 35 ms of it and no systematic offset. Recordings joined part-way or interrupted were noticeably worse, which is why those are never shared.

## Helper app for computers

The **DanceDance helper** is a small free app for a Mac or Windows computer. While it runs, DanceDance uses your computer to download a song's audio and find its beat before the song starts. You don't need the microphone or tab sharing, and the beat map is shared so everyone else gets the song in sync too. It's optional.

> **Not published yet.** The helper's download links below start working once the owner publishes the first helper release (see [Publishing the helper](#publishing-the-helper)). Until then they give "Not Found".

### Download

- Mac with an Apple chip (M1 or newer): [dancedance-helper-macos-arm64.zip](https://github.com/ryee-dao/dancedance/releases/download/helper/dancedance-helper-macos-arm64.zip). To check your chip, open the Apple menu → **About This Mac**.
- Mac with an Intel chip: [dancedance-helper-macos-x64.zip](https://github.com/ryee-dao/dancedance/releases/download/helper/dancedance-helper-macos-x64.zip)
- Windows (64-bit): [dancedance-helper-windows-x64.exe](https://github.com/ryee-dao/dancedance/releases/download/helper/dancedance-helper-windows-x64.exe)
- Linux (x86-64): [dancedance-helper-linux-x64.tar.gz](https://github.com/ryee-dao/dancedance/releases/download/helper/dancedance-helper-linux-x64.tar.gz). Unpack it and run `./dancedance-helper`.

All downloads, with their checksums, are on the [helper release page](https://github.com/ryee-dao/dancedance/releases/tag/helper). **Options → Helper app → Get the helper** links there too.

### First run on a Mac

The app isn't signed by Apple, so macOS warns you the first time. This is expected.

1. Open the downloaded zip. You get a file called **DanceDance Helper**. Move it somewhere permanent, for example your Applications folder.
2. Double-click it. macOS says it "cannot be opened" or "could not verify" it. Click **Done** (not Move to Trash).
3. Open **System Settings → Privacy & Security**. Scroll down to the message about "DanceDance Helper", click **Open Anyway** and enter your password. On older macOS you can instead right-click the file, choose **Open**, then **Open**.
4. Double-click it again and choose **Open**. A Terminal window opens. That window *is* the helper.

This allows only this one app. Don't turn off Gatekeeper or run commands that remove protections for everything.

### First run on Windows

Double-click the `.exe`. If Windows says "Windows protected your PC", click **More info → Run anyway**. Your browser may also warn that the file "isn't commonly downloaded": choose **Keep**. A black console window opens. That window is the helper.

### Using it

1. Start the helper. The first start takes a few seconds longer while it downloads the YouTube downloader it uses (yt-dlp, about 37 MB, checked against its published checksum).
2. A page opens in your browser saying **DanceDance helper is running**. Click **Open DanceDance**.
3. The first time, Chrome and Edge ask whether DanceDance may connect to "apps on this device" (or "your local network"). Choose **Allow**. That's how the page talks to the helper.
4. Leave the helper window open while you dance.

When a song has no beat map, the "Starting soon" screen shows *Getting the song…* then *Finding the beat…*, and the song starts in sync. While DanceDance is open and no song is playing, the helper also quietly finds the beat of songs that have no map yet: about one song every 25 seconds, at most 20 each time you open the app, pausing while you dance. **Options → Helper app** shows whether it's running and how far it has got.

**Stopping it.** Close its window, press Ctrl+C in it, or click **Stop the helper** on its page.

**Starting it automatically (optional).** You set this up yourself; the helper never changes these settings.

- Mac: **System Settings → General → Login Items → Open at Login → +**, then choose DanceDance Helper.
- Windows: press Win+R, type `shell:startup`, press Enter, and put a shortcut to the `.exe` in the folder that opens.

**Which browsers.** Chrome and Edge work, and Firefox once you allow its one-time question about connecting to apps on this device. Safari doesn't let secure websites talk to apps on the same computer, so the helper isn't expected to work in Safari. On a Mac, use Chrome, Edge or Firefox with it.

**Privacy.** The helper only talks to YouTube (to download songs), to GitHub (for yt-dlp updates) and to the DanceDance page on the same computer. Other websites are refused. The song's audio goes into a private temporary folder and is deleted as soon as the page has it. The page keeps only the small beat map, which is the only thing uploaded. The helper keeps only yt-dlp and a small log in its own folder (Mac: `~/Library/Application Support/DanceDance Helper`, Windows: `%LOCALAPPDATA%\DanceDance Helper`). Delete that folder and the app to remove it completely.

**If it says YouTube blocked it.** YouTube sometimes asks a home connection to "prove it's not a bot". Wait an hour or so. If it says YouTube changed something, the helper updates yt-dlp by itself (at most once a day, or sooner after a failure). If that doesn't help within a few days, download the helper again.

## Android TV app

The TV app is the same DanceDance inside a small Android shell, for a projector or TV you control with a remote. It differs from the website in a few ways:

- **Audio only.** There's no YouTube player on the TV. The app downloads just the song's audio and plays that. It prefers Opus/WebM, the same stream the cloud maps are made from, so beats line up with what you hear; it uses M4A only if the projector can't play Opus, and then removes the format's 36 ms of silent lead-in. Up to 300 MB of songs (roughly 70) are kept so they start instantly next time; the songs you haven't played for longest are deleted first.
- **It finds the beat on the projector.** If a song has a beat map, the TV uses it. Otherwise the projector analyses the downloaded song while the "Starting soon" screen is up, usually in a few seconds. If that takes longer than 15 seconds, it analyses the first 30 seconds, starts the song and finishes the rest in the background. It never uses a microphone.
- **You use your phone, not typing.** The TV shows a QR code; your phone does the rest.
- **Remote control.** Arrows move, OK chooses. Back goes back one screen; Back on the song list closes the app. During a song, Left and Right change the audio offset.

### Install on the Epson projector

You do this once. The projector needs to be on Wi-Fi.

1. On the projector, open the **Google Play Store**, search for **Downloader** (by AFTVnews) and install it.
2. Let Downloader install apps: **Settings → Apps → Security & restrictions → Unknown sources**, then turn on **Downloader**. On some models the path is **Settings → Device Preferences → Security & restrictions → Unknown sources**.
3. Open **Downloader**. If it asks for access to files, allow it.
4. In the address box, type this and choose **Go**:
   `https://github.com/ryee-dao/dancedance/releases/latest/download/dancedance.apk`
5. When the download finishes, choose **Install**, then **Done**. Downloader offers to delete the downloaded file: choose **Delete**, the app is already installed.
6. Press **Home**, open the **Apps** row and start **DanceDance**. To pin it to your favourites, highlight it, hold OK and choose **Add to favourites**.

### Link your playlist with the QR code

1. The first time it starts, DanceDance shows a QR code. Later, choose **Add songs from your phone** at the top of the song list to get it back.
2. Make sure your phone is on the same Wi-Fi as the projector, then scan the code.
3. On the page that opens (**DanceDance on your TV**), choose **Link your playlist** and paste your YouTube playlist link. Optionally paste a GitHub token (see [TV token](#optional-a-github-token-for-the-tv)).
4. Press **Send to TV**. The phone says whether the playlist could be read, and the TV loads it straight away.

The TV reads your playlist again every time the app opens, so songs you add on your phone show up by themselves.

### Find a song from your phone

No GitHub token needed.

1. On the phone page, choose **Find a song** and search for a song and artist.
2. Tap the right match. Its length comes from Apple's iTunes catalogue, or from Deezer's for songs Apple's search doesn't list (often explicit songs).
3. The TV searches YouTube itself and suggests the best video, using the same rules as the cloud job (official lyric video or official audio first, then a popular lyric video, then the artist's own audio track; no live versions, remixes, covers, sped-up versions or wrong lengths).
4. Press **Add to my TV**, or **Add this one instead** under one of the other suggestions.

The song appears in **My added songs** on the TV right away. Songs added this way are stored on the TV only and never reach the cloud job (the TV finds the video and works out the beat itself); remove them from **Songs you added** at the bottom of the phone page. Songs added on the website also show up on the TV, except those added there **only on this device**.

### Diagnostics

If the projector feels slow or the coach looks choppy, go to **Options → Graphics → Diagnostics** (also under **Add songs from your phone → Diagnostics**). Play a song first, then read:

- **Frame time**: how long the projector takes to draw each frame. Under 20 ms (50+ fps) is smooth, 20–33 ms is fine, over 33 ms (under 30 fps) looks choppy. "Long frames" counts frames over 50 ms, which show as hitches.
- **Graphics**: the drawing level in use (Full, Smooth or Smoothest), the picture's resolution, how many frames per second are actually drawn, and why that level was chosen.
- **Last beat analysis**: how long the projector took to find the beats in the last new song. The target is under 15 seconds.
- **Song cache**: how much downloaded audio is stored.
- **Cloud trigger** and **Last trigger**: whether the TV can start the beat-map job and what GitHub answered last time. "Rejected the token" means the token needs replacing: re-link from your phone with a new one.

**Options → Graphics** sets how the coach is drawn: **Auto** (default), **Smooth (simpler)** or **Full**. On the TV, Auto starts with Smooth: the glows behind the coaches stay still instead of pulsing on the beat, only the parts that move are redrawn each frame, and the coaches are put together from pre-drawn pieces (each limb segment, hand, shoe and face part is drawn once into a picture and then just placed and turned every frame; weak TV chips are slow at drawing outlined shapes but fast at placing pictures). The pieces are drawn while the countdown runs and a little ahead during the song, and kept for the next song. Some devices (those that draw the canvas without the graphics chip) are faster with outlined shapes than with pictures, so the first time Smooth takes over about 22 ms a frame, Auto draws the coach the other way for two seconds and keeps whichever was faster (remembered for the following songs). If frames still take over about 22 ms for two seconds, it drops to **Smoothest**: 960×540, drawn 30 times a second (the moves still follow the music's clock exactly). It never steps back up during a song; the next song starts where the last one ended. **Full** draws everything fresh every frame, exactly as before. **Show the frame rate on the play screen: On** puts the frame rate, level and resolution in the bottom corner while you dance.

**Graphics test** (Options → Graphics → Diagnostics → Run graphics test on the TV; `?gfxtest=run` on the web): rows **F** are the coach / duo drawn with paths (as before the pre-drawn pieces), rows **W** the coach / duo as Smooth and Smoothest draw them now, **Q** concave filled shapes without outlines (60 and 180) and **T** thin 1.5 px strokes. The notes under the table give the draw calls per frame and, for the W rows, the pre-drawn pieces (count, memory, how many were made or drawn as paths while measuring).

If the frame time is consistently over 33 ms even at Smoothest, note the numbers: drawing the coach natively on Android is the planned fallback.

### Updating the TV app

Once the owner has made a new release (see [TV releases](#tv-app-releases)), the app finds it by itself: a small **Update available: 0.6.0** button appears next to **Options** on the song list a few seconds after the app opens. It never takes the focus or interrupts a song; press Right from **Options** to reach it.

1. Choose **Update available** (or **Options → App update**).
2. Choose **Update**. The download takes a minute; the bar shows how far it is. **Back** or **Cancel** stops it.
3. The app checks the download: it must be DanceDance, newer than what's installed, and signed with the same key. Otherwise it refuses and says why.
4. **The first time only**, Android asks whether DanceDance may install apps. The app opens that settings screen for you: turn on **DanceDance** (**Allow from this source**), then press **Back**. The update carries on by itself.
5. Android shows **Do you want to update this app?**: choose **Update** (or **Install**). DanceDance closes while it updates. If it doesn't open again by itself, start it from the **Apps** row. It says **Updated to 0.6.0** once.

Your playlist and settings are kept. The app asks GitHub at most once each time it opens (without any token); **Check again** or **Retry** in Options asks again.

**Still needs Downloader:** the very first install, and any update over a build signed with a different key (installs from before the signing key was set up used a temporary key). Then **Options → App update** says this one update needs a manual reinstall and shows the address: uninstall DanceDance (**Settings → Apps → DanceDance → Uninstall**), install it with Downloader as in [Install on the Epson projector](#install-on-the-epson-projector) (the address is in Downloader's history) and re-link your playlist. The same applies if Downloader ever says **App not installed**.

### TV troubleshooting

- **"YouTube changed something. Update the app (NewPipe Extractor v0.x.y)."** The TV reads YouTube with a library called NewPipe Extractor, which needs an update when YouTube changes. The owner bumps it (see [Updating NewPipe Extractor](#updating-newpipe-extractor-for-the-tv)). Songs already downloaded keep playing meanwhile.
- **"YouTube is asking this projector to prove it isn't a bot."** YouTube is temporarily limiting your home connection. Wait an hour or so. Downloaded songs still play.
- **The phone can't open the QR page.** Phone and projector must be on the same Wi-Fi, with the phone's mobile data off or Wi-Fi preferred. Guest networks and networks with "AP/client isolation" block devices from talking to each other; use your main Wi-Fi. The page only works while the QR screen is open on the TV.
- **A song is skipped as "Unavailable" or "Can't play here".** The video was removed, made private, is age-restricted or is blocked in your country. Replace it in your playlist.

## Owner's guide

### At a glance: things only the owner can do

- [ ] **Redeploy the relay** (`npx wrangler deploy` in `cloudflare/add-song-worker`). On 2026-11-11 the live relay's `/health` did not yet report `mapDailyLimit`, which the current code does, so it looks older than the code and may not accept shared beat maps (`POST /map`). The current code also accepts the per-bar readings and song traits shared maps now carry (an older relay refuses them; the app then shares the map without them, traits first). The relay code now also accepts the optional traits of analyser 1.4.0 (`intensity`, `halfTempo`, `doubleTempo`; `OPTIONAL_TRAIT_KEYS` in `src/core/analysis/traits.ts`, numbers 0..1, and its tests check its key lists equal the app's), but until it is redeployed the live relay refuses them and shared 1.4.0 maps go up without traits. After deploying, check `https://dancedance-add-song.ryee.workers.dev/health?probe=1`. The relay now also has `GET /runs` and reports `"version": 2`; until it is redeployed, **Options → Songs** says "The relay works, but it's an older version than this app" and the app reads run status from GitHub directly (fewer checks an hour).
- [ ] **Redeploy the relay for version 4** (`npx wrangler deploy` in `cloudflare/add-song-worker`). Until then the app won’t send **Only on this device** songs (an older relay would put them on the shared list), **Delete for everyone** says the relay is too old, and there are no free songs: with `ADD_PASSPHRASE` set, every add needs it, as before.
- [ ] **Turn on free songs** (3 per person before the passphrase): `ADD_PASSPHRASE` must be set (`npx wrangler secret put ADD_PASSPHRASE`). Make the store that keeps the counts once: `npx wrangler kv namespace create FREE_ADDS_KV`, paste the `id` it prints into the commented `[[kv_namespaces]]` lines of `cloudflare/add-song-worker/wrangler.toml` (remove the `# `), then `npx wrangler deploy`. Check that `/health` shows `"freeAdds": 3` and `"freeAddsStore": true`. Without the store, the passphrase is needed for every add. Without `ADD_PASSPHRASE` there is no limit at all. Songs people added before this aren’t counted: everyone starts with 3.
- [ ] **Turn on Delete for everyone**: `npx wrangler secret put DELETE_PASSPHRASE` (pick one different from the add passphrase; it takes effect at once, no deploy needed), then give it only to people you trust. `/health` then shows `"remove": true`. Without it nobody can delete songs.
- [ ] **Publish the first helper release** (tag `helper-v0.1.0`). Until then the helper download links don't work.
- [ ] **Keep the repository settings and variables below in place**, especially `ADD_SONG_URL`.
- [ ] **Run `npm run beatmaps:local -- --push`** on your Mac now and then, to turn pending songs into proper beat maps while GitHub's runners are blocked.
- [ ] Optional: add `YT_COOKIES` from a **spare** Google account so the cloud job can download again.
- [ ] Optional: set up the TV signing key (needed before updates can install over the current app without an uninstall).
- [ ] Every 60 days of no activity: re-enable the hourly **Beat maps** workflow if GitHub paused it.

### Repository settings

In [ryee-dao/dancedance](https://github.com/ryee-dao/dancedance) (or your fork):

1. **Settings → Pages → Build and deployment → Source: GitHub Actions.**
2. **Settings → Actions → General → Workflow permissions → Read and write permissions → Save.** This lets the beat-map job commit beat maps.
3. Add the variables and secrets below under **Settings → Secrets and variables → Actions** (Variables tab or Secrets tab).

The repository must be public for free GitHub Pages and unlimited Actions minutes.

| Name | Kind | Used by | What it's for |
| --- | --- | --- | --- |
| `PLAYLIST_URL` | variable | Beat maps | Your playlist link. Without it the job only handles the starter pack and added songs. |
| `ADD_SONG_URL` | variable | Deploy site | The relay address, built into the site, e.g. `https://dancedance-add-song.ryee.workers.dev`. Keep it set: when it's empty, the deploy job builds with an empty value, which overrides the address in `.env`. |
| `YTDLP_VERSION` | variable | Beat maps | Optional. Pins yt-dlp to a release, e.g. `2026.10.26`. Delete it to go back to the latest. |
| `YT_COOKIES` | secret | Beat maps | Optional. YouTube cookies from a spare account, if runners are bot-blocked. |
| `COOKIE_REFRESH_TOKEN` | secret | Beat maps | Optional. Token with only "Secrets: read and write" on this repo; lets the job keep `YT_COOKIES` fresh. |
| `ANDROID_KEYSTORE_B64` | secret | Android TV app | Signing key, base64. |
| `ANDROID_KEYSTORE_PASSWORD` | secret | Android TV app | Keystore password. |
| `ANDROID_KEY_ALIAS` | secret | Android TV app | `dancedance`. |
| `ANDROID_KEY_PASSWORD` | secret | Android TV app | Key password (the same as the keystore password with the command below). |

The relay's GitHub token is **not** stored in GitHub; it lives in the Cloudflare Worker.

### The workflows

| Workflow | Runs when | What it does |
| --- | --- | --- |
| **Deploy site** (`deploy.yml`) | Every push to `main`, by hand, or after **Beat maps** commits | Type-checks, tests, builds and publishes to GitHub Pages. A change of song data only (beat maps, song lists) skips the type-check and tests. |
| **Beat maps** (`beatmaps.yml`) | Every hour (at :23), by hand, from the relay | Makes beat maps for songs without one, adds songs by search, publishes shared maps ("Contributed beat map" runs), then redeploys. |
| **Android TV app** (`android.yml`) | A pushed `v*` tag, or by hand | Builds `dancedance.apk` and publishes a release. |
| **Helper app** (`helper.yml`) | A pushed `helper-v*` tag, or by hand | Tests and builds the four helper downloads and updates the `helper` release. |

**Beat maps → Run workflow** has optional fields: **video_id** processes one video (the 11 characters after `v=`); **force** redoes songs that already have a map; **add_artist**, **add_title** and **add_duration** add a song by search (length in seconds, looked up when empty); **remove_video** deletes the added song with that YouTube video ID for everyone (what **Delete for everyone** does). Leave **add_unlisted** and **add_queue** (filled in by the app) and **map_json** (filled in by the relay) empty. A normal run handles up to 25 songs.

**add_unlisted** (a 22-character code the app makes): the song is found and its beat map made, but it is never put in `songs.json`, `genres.json` or the preview lookups; the job answers in `songs-status.json` under `~<code>` with the video ID and whether the map exists, without artist or title, and drops the answer after 30 days. Such runs are named "Add song: (only on one device)". **remove_video**: takes the song off `songs.json`, deletes its beat map and its entries in `beatmaps/status.json` and `genres.json` (unless the starter pack, the playlist or another entry uses the video) and rebuilds `beatmaps/index.json`. It leaves a `removed` note for the song in `songs-status.json` for 90 days, so a run that started before the delete, or a browser re-sending the song, doesn’t bring it back; adding the song again on purpose does. Running it twice changes nothing; a video that isn’t an added song changes nothing. These runs are named "Remove song", don’t download anything, and don’t wait behind other runs. The commit and the run stay in the repository’s history: deleting removes the song from the site, not from git.

### The Cloudflare relay

A tiny Cloudflare Worker (free plan) holds a GitHub token so that browsers don't need one. This repository's relay is `https://dancedance-add-song.ryee.workers.dev`, configured in `cloudflare/add-song-worker/wrangler.toml` (`GITHUB_REPO = "ryee-dao/dancedance"`, `ALLOWED_ORIGINS = "https://ryandao.dev,https://ryee-dao.github.io,http://localhost:5173"`).

What it accepts:

- `POST /add`: add a song. The app sends the song's Apple track ID (plus artist, title and length); the Worker looks it up with Apple itself and starts **Beat maps**, using the app's details only if Apple's lookup fails. Soft limit `DAILY_LIMIT`, default 30 a day (it counts manual runs of the job in the last 24 hours, other than shared maps and deletes). Since version 3 it also takes a YouTube video the person chose for the song (`video`, an 11-character ID, and `force` for **Use it anyway**), checked strictly and passed to the job as the `add_video` and `add_video_force` inputs. An older relay would drop the video and search instead, so the app doesn't send links to one. Since version 4 it takes `unlisted` (**Only on this device**: a 22-character code, also on waiting songs in `queue`), checked strictly, passed on as `add_unlisted`, and echoed as `"unlisted": true`; an older relay would drop it and the song would be shared, so the app never sends one there.
- `POST /remove` (version 4): `{"videoId": "<11 characters>"}` with the delete passphrase in the `X-Delete-Passphrase` header. Same origin check as `/add`. It starts **Beat maps** with `remove_video`. Refused (`not-configured`) unless the `DELETE_PASSPHRASE` secret is set, so it is never open; a wrong passphrase is refused (`passphrase`). Soft limit `REMOVE_DAILY_LIMIT`, default 10 a day.
- `POST /map`: a shared beat map. It checks the map and starts a short "Contributed beat map" run. Soft limit `MAP_DAILY_LIMIT`, default 60 a day, counted separately.
- `GET /runs`: read-only status of the latest **Beat maps** and **Deploy site** runs (state, conclusion, times, job names and a few flags: which part of the job is running, whether a failure was in the tests, the build or the download, and whether YouTube rejected the sign-in; never run titles, step names, inputs or logs), cached for a minute. The app's song-adding check and progress bar use it; with an older relay they ask GitHub directly instead, which allows only 60 such questions an hour per network.
- `GET /health`: shows it's running, and its `version` (the app says "redeploy the relay" while it is older than the app expects), whether a passphrase is set, `freeAdds` (songs each person may add without it; `null` = no limit), `freeAddsStore` (whether the store for the counts is set up) and `remove` (whether deleting is switched on). Never a secret. `GET /health?probe=1` also looks up one well-known song with Apple and shows `"apple": "ok"` or what went wrong (`apple-403` if Apple refuses the Worker, `apple-timeout`, `apple-bad-json`). Either way it still adds songs using the details the app sends.

It only accepts requests from `ALLOWED_ORIGINS`. If you set the optional `ADD_PASSPHRASE` secret, each person (by network address) can still add `FREE_ADDS` songs without it (default 3; `0` = always ask), after which the relay answers `passphrase-needed` and the app asks for it once per browser (**Options → Relay passphrase**). The count lives in a Workers KV namespace bound as `FREE_ADDS_KV`, keyed by an HMAC of the address made with `ADD_PASSPHRASE` (IPv6 addresses by their first half), never the address itself; it is kept for about a year, and changing `ADD_PASSPHRASE` starts everyone’s count again. A song already counted for that address (a retry, a pasted link, **Use it anyway**) is free; waiting songs re-sent with a new request ride along only if they were counted. Without the KV binding the passphrase is needed for every add, as before. A request with the right passphrase is never counted; a wrong one is always refused. Sharing beat maps still needs the passphrase when one is set. This is a soft limit: people sharing a network share the 3, and someone who changes networks gets 3 more.

`DELETE_PASSPHRASE` (optional secret, separate from `ADD_PASSPHRASE`) switches on **Delete for everyone**. The app keeps it in the browser after a delete worked. It isn’t rate-limited per guess, so pick a long one.

**Set it up or redeploy it.** The Worker doesn't update itself: after any change in `cloudflare/add-song-worker`, deploy again.

1. Make a fine-grained GitHub token: profile picture → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**. **Repository access:** *Only select repositories* → this repository. **Repository permissions → Actions:** *Read and write*. Nothing else.
2. From the project folder:
   ```sh
   cd cloudflare/add-song-worker
   npx wrangler login
   npx wrangler secret put GITHUB_TOKEN      # paste the token (first time, or when it expires)
   npx wrangler secret put ADD_PASSPHRASE    # optional: needed beyond the free songs
   npx wrangler secret put DELETE_PASSPHRASE # optional: switches on "Delete for everyone"
   npx wrangler kv namespace create FREE_ADDS_KV   # once, for the free songs: paste the id into wrangler.toml
   npx wrangler deploy
   ```
   `deploy` prints the Worker's address.
3. Set the repository variable `ADD_SONG_URL` to that address and run **Actions → Deploy site → Run workflow**. For local builds, `.env` holds the same address (`VITE_ADD_SONG_URL`).
4. Check `https://<worker address>/health?probe=1`.

**For a fork:** change `GITHUB_REPO` and `ALLOWED_ORIGINS` in `wrangler.toml` to your own. Without a relay, the site shows **Connect to GitHub** under **Options → Songs**, where each browser can paste either a relay address or a GitHub token (made as in step 1). The token is stored only in that browser and only ever sent to GitHub; **Disconnect** forgets it. The worst someone with the token could do is start or cancel the repository's jobs. Without a relay, listening maps aren't shared and there are no free-song limits. **Only on this device** and **Delete for everyone** work with a token too (no delete passphrase: the token already lets you run the job); they need the current `beatmaps.yml` on GitHub (an older one refuses the request rather than share the song).

### TV app releases

Release `v0.1.0` exists. The TV always installs from `https://github.com/ryee-dao/dancedance/releases/latest/download/dancedance.apk`, which points at the newest release marked "Latest".

To make a newer build:

1. Push a higher version tag from the project folder, for example:
   ```sh
   git tag v0.2.0 && git push origin v0.2.0
   ```
   Or use **Actions → Android TV app → Run workflow**, which publishes a release named `tv-build-<run number>`.
2. After a few minutes `dancedance.apk` is on the **Releases** page. The TV shows **Update available** the next time the app opens (see [Updating the TV app](#updating-the-tv-app)).

The app compares versions through the release: the tag gives the version name (`v0.6.0` → 0.6.0) and a hidden `dancedance-version-code` line the workflow writes into the release notes gives the build number, which decides. Don't edit that line out. Drafts and pre-releases are ignored.

The build bakes in the Pages address (where beat maps live) and the repository name (for the TV's trigger), so there's nothing to configure in the app.

#### Signing key (one-time, strongly recommended)

Android only installs an update over an existing app if both are signed with the same key. Without your own key, each release gets a throwaway key, so every update needs an uninstall and a re-link. Without the secrets the build still works but shows a yellow warning that the APK is debug-signed.

1. On your computer, in a folder **outside** this project:
   ```sh
   keytool -genkeypair -v -keystore dancedance-release.jks -alias dancedance \
     -keyalg RSA -keysize 4096 -validity 10000
   ```
   Choose a strong password and keep it. Any name values are fine. `keytool` comes with Java; if you don't have it, `brew install openjdk@17` and run `$(brew --prefix openjdk@17)/bin/keytool`.
2. Turn the file into text: `base64 -i dancedance-release.jks | pbcopy` (Mac, copies it) or `base64 -w0 dancedance-release.jks` (Linux, prints it).
3. Add the four `ANDROID_*` secrets from the table above.
4. Keep `dancedance-release.jks` and its password safe, for example in a password manager. If you lose them, the next update needs an uninstall. Never commit the file (`.gitignore` already ignores `*.jks` and `*.keystore`).

#### Optional: a GitHub token for the TV

With a token, the TV can ask GitHub to run **Beat maps** right away for playlist songs without a map, instead of waiting for the hourly run. While GitHub's runners are blocked by YouTube this helps little, because the TV makes its own beat maps anyway.

1. Make a fine-grained token: **Token name** `DanceDance TV`, **Expiration** up to a year, **Repository access** *Only select repositories* → this repository, **Repository permissions → Actions:** *Read and write*. GitHub adds "Metadata: Read-only" by itself.
2. Copy it (it starts with `github_pat_`) and paste it into the phone page when you link the TV. It's stored encrypted on the TV and never shown again. Don't store it in GitHub.

When it expires, **Diagnostics** says so; re-link with a new one.

#### Updating NewPipe Extractor for the TV

1. Check <https://github.com/TeamNewPipe/NewPipeExtractor/releases> for a release newer than the one in the error message.
2. In `android/gradle/libs.versions.toml`, change the one line marked "bump this": `newpipeExtractor = "v0.27.1"` (current) to the new version.
3. Commit, push, and push a new `v…` tag. Then update the TV.

If there's no newer release yet, wait a few days and check again.

### Publishing the helper

The helper's code is in `helper/` (TypeScript for Deno, built into single files with `deno compile`, no installer). No helper release exists yet. To publish one:

1. Set `"version"` in `helper/deno.json` (it is `0.1.0` now; raise it for later releases) and commit.
2. Push a matching tag:
   ```sh
   git tag helper-v0.1.0 && git push origin helper-v0.1.0
   ```
   Or use **Actions → Helper app → Run workflow**.
3. The job tests, builds the four downloads and creates (later: updates in place) the release tagged **`helper`**, so the download links never change. That release is never marked "Latest", so the TV's `releases/latest/download/dancedance.apk` keeps pointing at the TV app. TV tags start with `v`, helper tags with `helper-v`.

Notes for maintenance:

- The site the helper trusts and opens is baked in from the repository name (`https://ryee-dao.github.io` and `https://ryee-dao.github.io/dancedance/`). For a custom domain, put a file named `dancedance-helper.json` next to the helper:
  ```json
  { "allowedOrigins": ["https://dance.example.com"], "siteUrl": "https://dance.example.com/", "allowLocalhost": true }
  ```
  `allowLocalhost` (default `true`) lets `http://localhost:*` dev servers use it.
- It listens on `127.0.0.1` only, port 47800 (or 47801, 47802 if taken). `GET /health` returns `{ ok, app, version, ytdlp, platform, ready, state }`; `GET /status` adds current downloads and recent results; `POST /audio` with `{"videoId":"<11 characters>"}` returns the audio, with error codes `blocked`, `outdated`, `unavailable`, `network`, `error`, `not-ready`, `busy` and `rate-limited`; `GET /` is its status page.
- Security: every request must carry `Host: 127.0.0.1:<port>` (blocks DNS rebinding). A request with an `Origin` must come from an allowed site; `POST /audio` requires one plus JSON, so it always gets a CORS preflight, which answers `Access-Control-Allow-Private-Network`. Only the video ID comes from the page; yt-dlp runs with a fixed argument list and no shell. At most 2 downloads at once and 8 a minute; audio is limited to 40 MB and 15 minutes, no live streams.
- yt-dlp is the official release binary (`yt-dlp_macos`, `yt-dlp.exe`, `yt-dlp_linux`), verified against the release's `SHA2-256SUMS` when downloaded and at every start, and updated when a newer release exists (checked at most daily).
- yt-dlp needs a JavaScript runtime for YouTube. The helper is built on Deno, so it acts as that runtime (`--js-runtimes deno:<helper>`), running YouTube's challenge script in a worker with no permissions. If a future yt-dlp changes how it calls Deno, songs fail as `outdated` until the helper is rebuilt.
- It downloads audio-only Opus/WebM (or M4A if that's all there is), which the browser decodes, so no ffmpeg is needed. Beats found from Opus match the cloud maps; AAC came out about 30 ms late in Chrome.
- Local checks: `cd helper && deno task test`, `deno task build` (all targets into `helper/dist/`, git-ignored) or `deno task build --target aarch64-apple-darwin`, and `deno task start` to run from source.

### Making beat maps on your own computer

Your home connection usually isn't blocked by YouTube, so your Mac can do what the cloud job can't. You need Node.js 22+, **yt-dlp**, **ffmpeg** and **Deno** (yt-dlp uses it for YouTube). On a Mac with Homebrew: `brew install yt-dlp ffmpeg deno`.

The all-in-one command, from the project folder:

```sh
npm run beatmaps:local            # pull, make every pending beat map, show what changed
npm run beatmaps:local -- --push  # ... then commit only the beat-map files and push them
```

It handles songs the cloud couldn't download (ignoring the usual waiting time), listed songs without a map and songs whose only map came from listening (up to 50 per run; change with `--limit <n>`; `--playlist <url>` overrides the playlist). It refuses to run if you have other uncommitted changes (`--allow-dirty` runs anyway and still commits only beat-map files). Without `--push` it stops before committing and lists what it would commit. Pushing starts the site deploy as usual.

Optional, to run it every 10 minutes while your Mac is on: save the following as `~/Library/LaunchAgents/app.dancedance.localsync.plist` (change the path), then run `launchctl load ~/Library/LaunchAgents/app.dancedance.localsync.plist`. Remove it with `launchctl unload` on the same file and delete the file. This is only an example; nothing installs it for you.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>app.dancedance.localsync</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/zsh</string><string>-lc</string>
    <string>cd "$HOME/path/to/dancedance" &amp;&amp; npm run --silent beatmaps:local -- --push</string>
  </array>
  <key>StartInterval</key><integer>600</integer>
  <key>StandardOutPath</key><string>/tmp/dancedance-localsync.log</string>
  <key>StandardErrorPath</key><string>/tmp/dancedance-localsync.log</string>
</dict>
</plist>
```

The lower-level tool, for one-off jobs:

```sh
npm run beatmaps -- --only <videoId>                     # one video
npm run beatmaps -- --limit 5                            # at most 5 songs this run (default 25)
npm run beatmaps -- --force                              # redo songs that already have a map
npm run beatmaps -- --retry-blocked                      # retry songs YouTube blocked, right away
npm run beatmaps -- --dry-run                            # list what would be processed; downloads nothing
npm run beatmaps -- --add "a-ha - Take On Me"            # add a song by search (length looked up on iTunes, else Deezer)
npm run beatmaps -- --add "a-ha - Take On Me" --dry-run  # just show which video it would pick
PLAYLIST_URL='https://www.youtube.com/playlist?list=…' npm run beatmaps
```

(`--contributed-map` is used only by the cloud job to check and publish a shared map.)

Where things are written: beat maps in `public/beatmaps/`; songs added by search in `public/songs.json` (fields: `videoId`, `title`, `artist`, `addedAt`, `durationSec`, `hasMap` — `false` until the map exists — then `note`, e.g. `"music-video"`, and `genre`, the iTunes genre, when known; then `genres`, the multi-source genre list from `src/genre` with `genreLevels` saying whether each entry is about the song or its album, and `artistGenres`, the artist's usual genres, kept apart as weak evidence; `public/beatmaps/index.json` repeats these for songs with a map, and `public/genres.json` keeps what every source said); songs that couldn't be added, and `map-pending` notes for listed songs still waiting for a map, in `public/songs-status.json`. Audio goes to a temporary folder and is deleted as soon as each song is analysed. To remove an added song for everyone, delete its entry in `public/songs.json`.

### When a job goes red

The app shows most of these too: **Options → Songs → Is adding songs working?** (and the top of **Add a song**) says when the last song job or site update failed, when YouTube is blocking or has rejected the job's cookies, and when an added song isn't on the site yet, with what to do. A failed run shows a red ✗ under **Actions**. Open it: the summary at the top says what went wrong. One song failing (private, removed or region-locked) doesn't turn the run red; something affecting every song does.

**"YouTube is bot-blocking this runner".** This is the current, expected state: YouTube refuses GitHub's servers. Songs still get listed and play (see [How the beat is found](#how-the-beat-is-found)). Either run `npm run beatmaps:local -- --push` on your Mac, or give the cloud job cookies:

> **Use a spare Google account, never your main one.** Google can flag or suspend accounts whose cookies are used by download tools. Create a new, throwaway account and use it for nothing else.

1. Install a browser extension that exports cookies in "Netscape" / `cookies.txt` format (for example "Get cookies.txt LOCALLY" for Chrome or "cookies.txt" for Firefox).
2. Open a **private/incognito window**. Allow the extension in private windows if asked.
3. In that window, sign in to YouTube with the **spare** account and play any video for a few seconds.
4. Still on youtube.com, export cookies for `youtube.com` and save the file.
5. **Close the private window without signing out.** Signing out cancels the cookies.
6. In GitHub: **Settings → Secrets and variables → Actions → Secrets → New repository secret**. Name `YT_COOKIES`, value: the whole file. Then delete the file from your computer.
7. Run **Beat maps** again by hand.

Cookies expire after weeks to months. If the error returns, repeat and update the secret. The job never prints the cookies.

**Optional: keep the session fresh automatically.** Add a second secret, `COOKIE_REFRESH_TOKEN`: a fine-grained GitHub token limited to this repository with only **Secrets: read and write** (github.com → Settings → Developer settings → Fine-grained tokens). With it, the job saves the cookies YouTube refreshes during each run back into `YT_COOKIES`, and on every scheduled run (after a random wait of up to 90 seconds) asks YouTube for the details of one published song (no download) so the session stays in use. At the first rejection it stops asking, and starts again by itself once you replace `YT_COOKIES` (it remembers the rejection in a secret it writes, `YT_SESSION_REJECTED`). This only stretches the life of a session: it cannot sign in again, so when YouTube ends the session you still export fresh cookies by hand. The token can overwrite this repository's secrets but cannot read them; it expires on the date you choose, and the job warns when saving fails.

**"Beat map pending" (a yellow warning on a green run).** Not a failure. With the signed-in session, YouTube now and then refuses the cloud job the audio of a particular video: "HTTP Error 403" on the download (it wants a "PO token" from the session) or "Requested format is not available". The job tries several ways (its defaults signed in, then once without cookies, then, with the PO token provider, the defaults with a token for every client and `mweb`, then `tv`, `tv_downgraded`, `web_safari`; each answer and how long it took is in the job log), then, for a song added by search, tries up to four other uploads of it that pass the same rules as adding one, except that these may be up to 3 s shorter than the official length (the first that works becomes the song's video, so the app plays the upload its beat map was made from; uploads YouTube also withheld are left alone for 3 days; playlist and starter songs keep their video), lists the song anyway, so it can be danced to straight away (the app finds the beat by listening), and tries again on later runs: after 1, 2 and 4 hours, then every 6 hours, for as long as it takes. Nothing needs doing. If a song still has no map after about a day, **Is adding songs working?** says so; `npm run beatmaps:local -- --push` on your Mac makes it at once.

**"YouTube handed over no audio this run".** Several songs were tried and YouTube refused every one: that is the session, not a song. Check the **Start the PO token provider** step of the run (it should end with "PO token provider ready"); without it (a warning says why) the job runs as before. The provider is [bgutil-ytdlp-pot-provider](https://github.com/Brainicism/bgutil-ytdlp-pot-provider), pinned in `beatmaps.yml` (Docker image by digest, plugin by checksum); set the repository variable `POT_PROVIDER` to `off` to skip it.

**"yt-dlp is out of date".** YouTube changed something and yt-dlp needs an update, which usually appears within days. The job installs the newest yt-dlp on every run, so it usually fixes itself; wait a day or two and run it again. If a new yt-dlp release is itself broken, pin an older one with the `YTDLP_VERSION` variable.

**"Could not read the playlist".** Check that `PLAYLIST_URL` is the full playlist link and the playlist is Public or Unlisted.

**The hourly job stopped running.** GitHub pauses scheduled workflows in a public repository after **60 days with no activity**, and emails you first. Go to **Actions → Beat maps** and click **Enable workflow**.

## How the dances are made

### The move library

The coach's moves are in two tiers.

- **Global moves (680)** suit any song and are used everywhere the level allows. They are the aerobics, pop, party and groove steps, plus style steps that read fine on any music. Of these, 338 are the original moves. **307 are named variations**: recombinations (one move's footwork under another's arms) that look clearly different. They were promoted to moves with their own names, such as *Grapevine Burst* or *Jumping Jack Curl*. The last 35 are new fitness moves: elbow strikes, uppercuts, front-kick combos and one-arm gym moves.
- **Genre sets (431 moves)** only make sense with their own music, so they are used only on songs of that genre:

| Genre set | Moves | Genre set | Moves |
| --- | --- | --- | --- |
| Rock | 51 | Country | 23 |
| Hip-hop | 50 | Swing & rock-and-roll | 34 |
| Latin | 51 | Afrobeats & amapiano | 19 |
| Disco & funk | 59 | Dancehall, reggae & soca | 14 |
| K-pop | 52 | Bollywood, bhangra & garba | 37 |
| | | Folk | 30 |
| | | Belly dance, hula, capoeira | 3, 6, 2 |

Rock has headbangs and air guitar, Latin has salsa, cumbia and samba steps, and K-pop has the point moves. All moves are defined in `src/core/choreo/families/*.ts`. The genre sets are listed in `src/core/choreo/genres.ts`; any move not listed there is global.

On top of these there are about 1,300 automatic variations. They are generated, checked and named "Move · variation", and each belongs to the same tier as its move. Two-player mode adds 24 partner-only moves.

Every move has to look clearly different from every other move. The automatic checks require it (`AUTHORING.md`); named variations meet twice the usual bar.

### How moves are weighted

Every move carries soft weights, worked out from its keyframes:

- **Tempo:** whether it suits slow, mid or fast songs. Hops, jogs and punchy moves suit fast songs; smooth, flowing ones suit slow songs.
- **Impact:** how much it jumps, squats and bounces.
- **Difficulty:** the authored difficulty, plus off-beat steps, travel and turns.

These weights multiply with everything else the routine already considers: the song's style, the section and the energy of each bar. They make a move more or less likely but never rule it out. A hop comes up often on Sweaty and on fast songs, and only now and then elsewhere.

Some rules are fixed:

- **Chill never jumps** (and never turns fast).
- **Genre moves appear only on songs of their genre.**
- **A signature nod appears only on its own song.**

`src/core/choreo/weights.ts` has the formulas and a short list of hand corrections.

### Levels

| Level | What changes |
| --- | --- |
| **Chill** | Low impact: never jumps, squats and stomps are rare. Nearly all simple moves, with a harder one now and then. Each move is held 4–8 bars, with almost no variations. |
| **Cardio** | Mostly easy and medium moves; a hard move or a hop now and then. Each move is held 2–8 bars (about 4 on average), with some variations and flourishes. |
| **Sweaty** | Leans toward hard, high-impact moves (jumps, squats), with a few more moves per section and the most variations. |

Each move repeats long enough to pick up, and every chorus opens with the song's signature combo.

**No move flashes by.** What you see as one move (one name on the NOW card) always lasts at least a bar and at least 2 seconds, on every level; nearly all moves last two bars or more. When the music leaves a beat or two over (an odd bar, the beats before the first bar, the end of a section), the move around it carries on or starts early; it is never filled with a quick extra move. The chorus combo is one move on the card ("Gallop + Lasso") for its whole length, a flourish at the end of a phrase keeps its move's name, and in two-player mode a call and response or a partner move shows one name per phrase. A drop still starts a new move on the drop.

### Choreography: the song's kit

Each song gets its own small cast of moves, picked once from the song (its style, tempo, energy and the level), each with a role:

- **Groove moves** carry the verses as a motif (A B C A; Sweaty has a longer one). Verse 2 is verse 1 with one move swapped, and later verses add a one-off now and then.
- **Build moves** take the verses' loudest stretches, **break moves** their quiet ones, as a contrast.
- **The chorus hook**: after the combo, the same three or four moves in the same order every chorus. Later choruses make the first one bigger (a variation of it); the final chorus also the second.
- **Power moves** for the drops.
- **Warm-up and intro moves** start the song gently; the outro cools down.

Moves are chosen to join well: the end of one move is close to the start of the next (arms, feet, height, facing), and the coach leads with the side that fits. This is one weight among the others, not a rule. Nothing bounces back and forth between two moves, and a song uses about as many different moves per minute as before.

Most of the kit is global moves. On a song that opens a genre set, genre moves get 20–40% of the dancing time (aiming at a third), placed as accents: the drop's power move first (a headbang on a rock drop), then the hook's third move, the end of the verse motif, a build move. The verse motif's main move and the hook's first move stay global. A song that opens no genre set uses no genre moves. Songs of the same style and tempo still get very different kits: the library is big.

In two-player mode, the players walk in to a partner move during the bar or two before it and walk back to their spots after it, at a walking pace (never a slide across the stage in a beat), and a partner move follows another one only when it starts where that one ended.

To see what a song gets: `npx tsx tools/choreo/routine.ts <videoId> [chill|cardio|sweaty] [play number] [--duo]`.

### Following the music

Beat maps made since analyser 1.2.0 also say, for every bar, how loud it is, how much bass it has and how much the groove changes from the bars before, and where the drops are (a quiet stretch or build suddenly giving way to heavy bass). The routine uses this:

- **The vibe.** Loud, bassy bars and drops lean toward vigorous moves (jumps, big arms, headbangs, within what the level allows; Chill never jumps); soft bars lean toward gentle ones. It's a weighting, not a rule. The song's tempo adds its own lean (see above).
- **When moves change.** Moves change on the music's phrase grid (every 2, 4 or 8 bars from the start of a section, never mid-phrase). A steady, loud passage such as a drop or a big chorus holds one move for 4–8 bars, switching to a variation of it half-way; a passage whose beat keeps changing gets shorter holds. A drop always starts a new move (a drop in a section's last bar starts the next section early). It's seeded and weighted, so holds vary.
- **Recurring moves.** Sections are built from the song's kit (see "Choreography" above): a verse that gets much louder than usual takes the build moves, one that drops right down the break moves.

Older maps without these readings, and songs still being learned by listening, use the sections' energy instead.

Beat maps made since analyser 1.3.0 also carry **song traits**: ten numbers from 0 to 1 that describe the whole song the same way for every song (unlike the per-bar readings, which are relative within the song), so a quiet piano ballad and a hard-rock song with the same iTunes genre come out different. They are `calm`, `drive` (drums), `fourFloor` (a kick on every beat), `halfFeel` (trap-style half-time backbeat), `bass`, `hats` (hi-hat / 16th density), `swing`, `syncop`, `heavy` (distortion, wall of sound) and `minor` (a weak guess). They don't change with how loud a song is mastered or which codec and bitrate it came in. Since analyser 1.4.0 (re-calibrated on real songs, tools/eval) they can also carry `intensity` (how hard the sound is, apart from how rhythmic: a soft song on a steady programmed beat has drive but little intensity) and `halfTempo` / `doubleTempo` (how plausible stepping at half or twice the map's tempo is, where the onsets alone cannot decide the octave). On the TV and for dropped files, a map from before 1.3.0, or with traits from before 1.4.0, gets its traits worked out from the song's audio while the song loads (a few seconds at most, once per song; then they are kept with the map). On the website, YouTube songs stream without the app seeing the audio, so their older maps stay as they are until the cloud job remakes them.

### Song styles

Each song gets a style, shown on the coach's NOW label (for example "Latin groove"). The style says which move families it leans toward, which body parts to favour, and a few themes. It also opens genre sets:

- A **tradition theme** opens its set. For example, "country" opens the country set and "afro" opens Afrobeats & amapiano.
- A **leading family** opens its set: rock, hip-hop, Latin, disco/funk or K-pop, when that family weighs at least 65% of the song's strongest one. When the song also has a tradition theme, only the strongest family counts. That keeps a country song from also getting headbangs.

An unknown song opens no genre sets: it gets a balanced pop mix of global moves. On a song that opens a genre, that genre's moves get 20–40% of the dancing time, as accents in the song's kit (see "Choreography" above). The song's family also favours the global moves tagged with it, so a rock song feels like rock without being all headbangs.

The style is decided in this order, first match wins:

1. The song's own `style` in `src/data/starter.json` (starter songs).
2. The artist, from a built-in table in `src/core/choreo/songStyle.ts` (any credited artist counts).
3. The iTunes genre recorded when the song was added.
4. Otherwise a balanced pop mix.

Words in the title add themes ("Hips", "Jump", "Spin", "Clap" …), and the tempo nudges the mix a little.

**To override a song's style**, add or edit its `style` in `src/data/starter.json`, for example:

```json
"style": { "families": { "latin": 1, "pop": 0.3 }, "themes": ["hips"], "focus": { "hips": 1.5 }, "signature": ["hip-sway", "hip-shake"] }
```

`signature` names one or two move ids (from `src/core/choreo/families/*.ts`) that open every chorus.

### Signature nods

A few famous songs open each chorus with the move everyone knows, for example Gangnam Style (gallop and lasso), Hips Don't Lie (hip sway and shake), The Twist, Stayin' Alive (disco point), U Can't Touch This, Party Rock Anthem (running-man shuffle) and Watch Me (whip and nae nae). The list is `SONG_SIGNATURES` in `src/core/choreo/songStyle.ts`. A nod's moves can belong to a genre set (the gallop and lasso are in the country set), so they turn up on their own song even when it doesn't open that genre, and nowhere else outside their genre.

### Same routine or new

Routines are worked out from the song, level and style, so with **Options → Routine → Same every time** a song always gets the same routine. **New every time** mixes in the play number, so each play casts a different kit; the chorus combo stays the same.

## Development

You need [Node.js](https://nodejs.org) 22 or newer.

```sh
npm install
npm run dev        # starts the app at http://localhost:5173
npm test           # runs the tests
npm run typecheck  # type-checks
npm run build      # production build into dist/
```

Demo benches, with the dev server running:

- `http://localhost:5173/coach-demo.html`: the single coach. For example `?mode=gallery&move=<id>` loops one move, `?mode=sheet&family=rock` shows a contact sheet, `?style=classic|human|sticker` picks the look, `?build=female|male` the version, `?compare=1` shows all three looks.
- `http://localhost:5173/duo-demo.html`: two-player mode (`?style=`, `?build=` for player 1; `?mode=sheet&moves=duo-elbow-swing&beats=0,1.5,3` shows partner moves at chosen beats).

To add or change dance moves, read `src/core/choreo/AUTHORING.md` (where moves live, coordinates, checks with `tools/moves/check.ts`, and the quality bar).

### Building the TV app on your own computer

You need Node.js 22+, JDK 17 and the Android SDK (platform 35, build-tools 35.0.0).

```sh
npm ci && npm run build            # the web app, bundled into the APK
cd android
./gradlew assembleDebug            # app/build/outputs/apk/debug/app-debug.apk
```

Builds made this way don't know the Pages address, so they have no cloud beat maps, no TV trigger and no update check; everything else works, including on-device analysis. To include them, add `-Pdancedance.pagesBaseUrl=https://ryee-dao.github.io/dancedance/ -Pdancedance.githubRepo=ryee-dao/dancedance` (or your fork's).

To try the updater locally, a debug build can ask a local server instead of GitHub: build with `-Pdancedance.versionCode=2 -Pdancedance.updateReleaseUrl=http://127.0.0.1:8765/latest.json`, serve a `latest.json` shaped like GitHub's release answer (`tag_name`, `body` with `<!-- dancedance-version-code: 3 -->`, `assets[0].browser_download_url` = `http://127.0.0.1:8765/…/dancedance.apk`) next to a debug APK built with `-Pdancedance.versionCode=3`, and run `adb reverse tcp:8765 tcp:8765`. Release builds ignore this setting.

### Setting up a fork

1. Create a public repository on GitHub. Don't add a README or licence.
2. Push this project: `git remote add origin https://github.com/<your-username>/<your-repo>.git` then `git push -u origin main`.
3. Follow [Repository settings](#repository-settings), then run **Actions → Beat maps → Run workflow** once (leave the fields empty). It redeploys the site when it finishes; if not, run **Actions → Deploy site**.
4. Your site is at `https://<your-username>.github.io/<your-repo>/`. Set up your own relay (see [The Cloudflare relay](#the-cloudflare-relay)), set `ADD_SONG_URL` to it and replace the address in `.env` (used for local builds). If you leave `ADD_SONG_URL` unset, the deployed site has no relay and offers **Connect to GitHub** instead.

## Limits and a note on YouTube's terms

- Downloading audio from YouTube, as the beat-map job, the helper, the local tool and the TV app do, is against YouTube's Terms of Service. So is playing videos in a near-invisible player. This project is for **personal use only**: don't run it as a public service.
- No audio is stored or uploaded anywhere: downloads go to temporary folders (or the TV's own song cache) and only beat maps, which are timings, are kept and shared.
- In practice the risks are that things break when YouTube changes, and that the account whose cookies you use (if any) gets flagged. That's why it must be a spare one.
- YouTube currently blocks GitHub's servers, so new songs rely on the other layers in [How the beat is found](#how-the-beat-is-found).
