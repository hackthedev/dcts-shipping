const mediaIcons = {
    play: '<path fill="currentColor" d="M7 4.5 20 12 7 19.5Z"/>',
    pause: '<path stroke-width="4" d="M8 5v14m8-14v14"/>',
    volume: '<path d="M11 4 5 9H2v6h3l6 5zM15 9a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12"/>',
    muted: '<path d="M11 4 5 9H2v6h3l6 5zM16 9l6 6m0-6-6 6"/>',
    expand: '<path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5"/>',
    collapse: '<path d="M9 4v5H4m16 0h-5V4m0 16v-5h5M4 15h5v5"/>'
};

function formatMediaTime(seconds) {
    if (!Number.isFinite(seconds)) return "--:--";

    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor(seconds / 60) % 60;
    const secs = String(Math.floor(seconds % 60)).padStart(2, "0");

    if (hours) return `${hours}:${String(minutes).padStart(2, "0")}:${secs}`;
    return `${minutes}:${secs}`;
}

function initMediaPlayer(media) {
    if (media.closest(".media-player")) return;

    const video = media.tagName === "VIDEO";
    const player = document.createElement("div");
    player.className = video ? "media-player video-embed-wrap" : "media-player audio-player";

    player.innerHTML = `
        <div class="media-controls">
            <button type="button" class="play-pause"></button>
            <span class="elapsed"></span>
            <input type="range" class="seek-bar" aria-label="Seek" min="0" step="0.1" value="0" disabled>
            <span class="duration"></span>
            <button type="button" class="mute"></button>
            <input type="range" class="volume-bar" aria-label="Volume" min="0" max="1" step="0.01">
            ${video ? '<button type="button" class="fullscreen"></button>' : ''}
        </div>`;

    const controls = player.querySelector(".media-controls");
    const play = controls.querySelector(".play-pause");
    const mute = controls.querySelector(".mute");
    const volume = controls.querySelector(".volume-bar");
    const seek = controls.querySelector(".seek-bar");
    const elapsed = controls.querySelector(".elapsed");
    const duration = controls.querySelector(".duration");

    let scrubbing = false;

    function setButton(button, icon, title) {
        button.title = title;
        button.setAttribute("aria-label", title);
        button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${mediaIcons[icon]}</svg>`;
    }

    function updateDuration() {
        const ready = Number.isFinite(media.duration) && media.duration > 0;
        seek.disabled = !ready;
        seek.max = ready ? media.duration : 1;
        duration.textContent = formatMediaTime(media.duration);

        if (video) player.dataset.duration = duration.textContent;
        updateTime();
    }

    function updateTime() {
        if (!scrubbing) seek.value = media.currentTime;

        const position = scrubbing ? seek.valueAsNumber : media.currentTime;
        elapsed.textContent = formatMediaTime(position);
        seek.style.setProperty("--progress", seek.disabled ? "0%" : `${position / media.duration * 100}%`);
        seek.setAttribute("aria-valuetext", `${elapsed.textContent} / ${duration.textContent}`);
    }

    function updateVolume() {
        const silent = media.muted || media.volume === 0;
        volume.value = silent ? 0 : media.volume;
        volume.style.setProperty("--progress", `${volume.value * 100}%`);

        if (silent) setButton(mute, "muted", "Unmute");
        else setButton(mute, "volume", "Mute");
    }

    function updatePlayback() {
        player.classList.toggle("playing", !media.paused);

        if (media.paused) setButton(play, "play", "Play");
        else setButton(play, "pause", "Pause");
    }

    function togglePlayback() {
        if (media.paused) media.play().catch(() => updatePlayback());
        else media.pause();
    }

    function loadVolume() {
        const saved = parseFloat(localStorage.getItem("dcts-video-volume"));
        if (saved >= 0 && saved <= 1) media.volume = saved;
    }

    media.controls = false;
    media.preload = "metadata";
    media.replaceWith(player);
    player.prepend(media);

    if (video) {
        media.playsInline = true;
        media.addEventListener("click", togglePlayback);

        const fullscreen = controls.querySelector(".fullscreen");
        setButton(fullscreen, "expand", "Fullscreen");

        fullscreen.addEventListener("click", () => {
            if (document.fullscreenElement === player) document.exitFullscreen();
            else if (player.requestFullscreen) player.requestFullscreen();
            else media.webkitEnterFullscreen?.();
        });

        player.addEventListener("fullscreenchange", () => {
            if (document.fullscreenElement === player) setButton(fullscreen, "collapse", "Exit fullscreen");
            else setButton(fullscreen, "expand", "Fullscreen");
        });
    } else {
        player.dataset.src = media.src;
    }

    play.addEventListener("click", togglePlayback);

    media.addEventListener("play", () => {
        loadVolume();

        for (const other of document.querySelectorAll(".media-player video, .media-player audio")) {
            if (other !== media && !other.paused) other.pause();
        }

        updatePlayback();
    });

    media.addEventListener("pause", updatePlayback);
    media.addEventListener("timeupdate", updateTime);
    media.addEventListener("durationchange", updateDuration);

    seek.addEventListener("input", () => {
        scrubbing = true;
        updateTime();
    });

    seek.addEventListener("change", () => {
        scrubbing = false;
        if (!seek.disabled) media.currentTime = seek.valueAsNumber;
    });

    seek.addEventListener("pointercancel", () => {
        scrubbing = false;
        updateTime();
    });

    mute.addEventListener("click", () => {
        if (media.volume === 0) {
            media.volume = 1;
            media.muted = false;
        } else {
            media.muted = !media.muted;
        }
    });

    volume.addEventListener("input", () => {
        media.muted = false;
        media.volume = volume.valueAsNumber;
    });

    media.addEventListener("volumechange", () => {
        localStorage.setItem("dcts-video-volume", media.volume);
        updateVolume();
    });

    for (const event of ["click", "touchstart", "touchmove", "touchend"]) {
        controls.addEventListener(event, e => e.stopPropagation());
    }

    loadVolume();
    updateDuration();
    updateVolume();
    updatePlayback();
}
