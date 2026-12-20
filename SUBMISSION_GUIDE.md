# ClearPath AI — Winter Hacks Final Submission Guide

> **Event:** Winter Hacks (Event 03 — Bharat Builds Tour · WeMakeDevs + AWS Builder Center)  
> **Theme:** *"Help someone get home through the fog"*  
> **Hard Video Cap:** Strictly `< 3:00` (target **`2:45 – 2:50`** so YouTube rounding never hits `3:00`)

---

## 1. Ready-to-Paste Winter Hacks Submission Writeup

Copy and paste the block below directly into the Winter Hacks submission portal (adjust the GitHub and YouTube URLs once uploaded):

```markdown
### ClearPath AI — Real-Time 60 FPS Winter Fog Vision Cockpit & AWS Strands AI Fog Copilot

**The Problem**
Every winter morning across Delhi-NCR, the Yamuna Expressway, and North India's NH-44 corridor, sudden dense fog and smog drop visibility below 50 meters — triggering multi-vehicle chain pileups and over 30,000 fog-related road crashes annually in India (14,583 fatalities in MoRTH annual data). Luxury vehicles rely on ₹1–5 lakh thermal/LiDAR ADAS, while everyday commuters, cab drivers, two-wheeler riders, and highway fleets drive blind.

**What ClearPath AI Does**
ClearPath AI turns any standard smartphone, dashcam, or laptop camera into a zero-hardware winter fog safety cockpit:
- **60 FPS Edge Atmospheric Restoration (WebGL2 FP16):** Inverts the Koschmieder atmospheric scattering model using a Sky-Tolerant Dark Channel Prior and Fast Guided Filter directly on the client GPU (`2.3–3.2 ms` per 720p frame) with an interactive split-screen curtain (`Auto-Sweep` hotkey `A`).
- **4 Driver View Modes (Hotkeys `1–4`):** (1) Atmospheric Dehaze, (2) Clear-Path ADAS Lane Corridor & Crimson Brake-Light Saliency brackets, (3) Turbo Fog Density Heatmap (`1 − t(x)` optical veil proving real transmission physics), and (4) Night Glare-Safe Amber with oncoming high-beam specular roll-off.
- **Physics-Grounded Telemetry HUD:** Computes live Koschmieder visibility in meters mapped to official **IMD India** fog tiers (Clear → Shallow → Moderate → Dense → Very Dense `< 50 m`), Fog Density Index (%), Hautière blind contrast recovery (+%), edge recovery, and saturation-clip guard (`σ_sat`).
- **3 Instant Input Modes:** Built-in Dawn Fog & Night Glare highway demos, drag-and-drop video/photo upload, and **Live Webcam with a real-time Koschmieder Volumetric Fog Stress-Test Injector (`0–95%`)** so anyone can test fog clearing live indoors.

**Who It Is For**
1. **Early-Morning & Night-Shift Commuters** on Delhi-NCR / Yamuna Expressway driving cars without ADAS.
2. **Two-Wheeler & Gig-Delivery Riders** needing glare-safe amber vision and eyes-free Indian English / Hindi (`en-IN` / `hi-IN`) voice warnings.
3. **Highway Bus, Truck & Fleet Operators** broadcasting 1-click Fog Patch Beacons to warn downstream traffic kilometers behind.

**Where AWS Fits (Deliberate Edge-to-AWS Hybrid Architecture)**
Life-safety fog clearing cannot wait on cloud round-trips, so pixel restoration runs on-device at 60 FPS while semantic safety reasoning, multimodal verification, voice dispatch, and fleet telemetry run on AWS:
- **AWS Open-Source Used Locally (Zero-Cost Default):**
  - **AWS Strands Agents SDK (`strands-agents==1.70.0`)** orchestrating 4 native `@tool` functions (`classify_imd_and_safe_speed`, `benchmark_visibility_recovery`, `prepare_voice_safety_alert`, `publish_fog_hazard_beacon`) streamed live to the cockpit over SSE.
  - **Powertools for AWS Lambda (`aws-lambda-powertools==3.42.1`)** emitting structured JSON logs and CloudWatch Embedded Metric Format (EMF) fog safety metrics.
  - **AWS SAM (`infrastructure/template.yaml`)** defining the complete serverless stack (HTTP API v2, ARM64 Python 3.12 Lambda via Mangum, DynamoDB 2-hour TTL `FogBeaconsTable`, encrypted S3 `SnapshotsBucket`, least-privilege IAM).
- **1-Env-Var AWS Cloud Upgrade (`ap-south-1`):**
  - Setting `AWS_BEARER_TOKEN_BEDROCK` unlocks **Amazon Bedrock Nova Lite (`apac.amazon.nova-lite-v1:0`)** multimodal hazard vision; full IAM adds **Amazon Rekognition** (raw vs. defogged `DetectLabels` A/B proof), **Amazon Polly** (`Kajal` Neural `en-IN`/`hi-IN` spoken alerts), and live **Amazon DynamoDB** beacon persistence.

**Real Measured Results (Live `1440×900` Chromium WebGL2 Verification)**
- **Throughput:** `59–61 FPS` (`2.3–3.2 ms/frame` on `WebGL2 FP16`, zero console errors)
- **Dawn Dense Fog (`1280×720`):** Visibility `21 m` (`IMD VERY_DENSE`, `≤ 25 km/h`), Fog Density Index `67.5%`, **Hautière Contrast Recovery `+130%`** (`RMS 0.10 → 0.23`), **Visible Road Edges `12.1% → 34.2%` (`+183%`)**, Saturation Clipping **`0.2%`** (artifact-free), **4/4 AWS Strands `@tool` calls** executed cleanly in `38 ms` (2 cycles).
- **Night Fog Glare (Mode 4 Amber):** `61 FPS` (`2.5 ms`), Visibility `33 m`, FDI `49.8%`, `+29%` contrast (`17.4% → 23.1%` edges) with oncoming LED glare visibly suppressed.
```

---

## 2. Minute-by-Minute `<2:50` Demo Video Recording Cue Card

**Before You Hit Record (30-Second Setup):**
1. Run `./start.sh` in terminal (auto-handles port 8000 if busy, prints `http://127.0.0.1:5173`).
2. Open `http://127.0.0.1:5173` in **Chrome full-screen** (`1920×1080` or `1440×900`), hide bookmarks (`Cmd+Shift+B`), zoom `100%`.
3. Confirm **`Voice`** is ON (`EN-IN`) in the top bar and your speaker/OBS audio captures spoken browser TTS clearly.
4. Click **`Raw`** (below the viewport) so the video opens on full thick raw fog (`100% Raw`).
5. Keep OBS Studio or macOS Screen Recording (`Cmd+Shift+5`) ready with a visible timer.

| Time | Duration | Exact Clicks / Hotkeys | What to Say (Punchy, ~140 wpm) |
| :--- | :---: | :--- | :--- |
| **0:00 – 0:20** | 20s | Start on **Dawn Fog** with **`Raw`** selected (100% raw dense white fog filling viewport). Point briefly at top red pill **`IMD: VERY DENSE · 21m`**. | *"Every winter morning across Delhi-NCR and the Yamuna Expressway, sudden dense fog drops visibility below 50 meters — driving over 30,000 crashes a year in India. Luxury cars have lakh-rupee thermal radar, while everyday commuters and two-wheeler riders drive blind. This is **ClearPath AI** — a 60 FPS edge fog-clearing cockpit and AWS Strands AI Copilot that runs on any standard camera."* |
| **0:20 – 0:55** | 35s | Click **`50/50`**, drag the glowing cyan **`<\|>`** slider smoothly left and right, then press **`A`** (**Auto-Sweep**). Glance cursor over the 4 top telemetry cards (`21 m`, `67.5%`, `+130%`, `60 FPS · 2.5 ms`). | *"Watch as I sweep the ClearPath curtain across this dense dawn highway clip. On the left is raw zero-visibility fog. On the right, our WebGL2 FP16 engine inverts the Koschmieder atmospheric scattering model in just 2.5 milliseconds at 60 frames per second — restoring vehicles, brake lights, and lane lines live. Up top, our telemetry HUD computes Koschmieder visibility at 21 meters — triggering an official IMD Very Dense Red Alert — with 67.5% fog density and +130% Hautière contrast recovery."* |
| **0:55 – 1:25** | 30s | Press **`A`** (stop sweep) → click **`Clear`** or **`50/50`**.<br>• Press **`2`** (*Clear-Path Corridor*) — pause 5s on lane guides + crimson brake-light brackets.<br>• Press **`3`** (*Fog Density Heatmap*) — pause 5s on Turbo `1 − t(x)` veil legend.<br>• Click **`Night Glare`** in top bar → press **`4`** (*Night Glare Amber*) — pause 5s showing oncoming headlight glare suppressed.<br>• Click **`Live Webcam`** → click **`82% Yamuna Whiteout`** preset → drag split slider across your live face/room! | *"ClearPath adapts to real winter hazards: Mode 2 overlays a Clear-Path drivable corridor and brake-light distance brackets; Mode 3 reveals our live optical-veil transmission heatmap proving real physics, not a contrast filter; and Mode 4 Night Amber rolls off blinding oncoming high-beams at 61 FPS. You can also drop in any dashcam clip or test live on your webcam — here's my live camera with 82% simulated Koschmieder fog on the left, cleared live on the right."* |
| **1:25 – 2:15** | 50s | Click **`Dawn Fog`** → press **`1`** → click **`50/50`**.<br>• Press **`Enter`** (or click **`Analyze Path (AWS Strands)`** in the right rail).<br>• Let the **4 live `@tool` trace rows** stream in (`classify_imd_and_safe_speed`, `benchmark_visibility_recovery`, `prepare_voice_safety_alert`, `publish_fog_hazard_beacon`) and **pause 4–5 seconds so the spoken voice alert plays clearly on mic/audio!**<br>• Click **`Broadcast Fog Patch Beacon`** — show the new live beacon card appear.<br>• Click **`Architecture`** in the top-right bar (keep modal open ~8 seconds, then press **`Esc`**). | *"Now, where does AWS fit? We built a deliberate Edge-to-AWS hybrid stack. Pixel dehazing runs locally in under 3 milliseconds so drivers never wait on network latency. Alongside it, our **AWS Strands Agents** Fog Copilot runs 4 native `@tool` calls streamed live over SSE — classifying IMD risk and safe speed, benchmarking Hautière contrast recovery, preparing a hands-free voice warning..."* *(pause 4s while voice alert speaks aloud)* *"...and publishing crowdsourced Fog Patch Beacons. One tap on Broadcast Beacon logs a 2-hour TTL alert matching our AWS SAM DynamoDB schema to warn vehicles kilometers behind. Opening Architecture shows the full stack: AWS Strands SDK v1.70, Powertools EMF metrics, and AWS SAM locally — upgrading to Amazon Bedrock Nova Lite, Rekognition, and Polly Kajal with a single environment variable."* |
| **2:15 – 2:35** | 20s | Hover over the **`Before vs. After Proof`** table on the bottom-right rail (`Visible Edges 12.1% → 34.2% (+183%)`, `RMS Contrast 0.10 → 0.23 (+130%)`, `σ_sat 0.2% Artifact-Free`). Optional: Alt-Tab 4s to `infrastructure/template.yaml` / `backend/copilot/tools.py`. | *"We don't guess whether restoration worked — ClearPath measures every frame live: lifting visible road edges from 12% to 34% (+183%) and doubling RMS contrast with just 0.2% saturation clipping. Everything — WebGL2 shaders, Strands agents, and AWS SAM infrastructure-as-code — is open source in our repository."* |
| **2:35 – 2:48** | 13s | Press **`A`** (**Auto-Sweep**) on **Dawn Fog** Mode 1 (`50/50` gliding cleanly) for a crisp closing visual. | *"Zero extra hardware, 60 FPS fog vision on any camera, and an AWS Strands AI Copilot built for Indian winter highways. ClearPath helps everyone make it home safely through the fog. Thank you!"* |

**Recording Tips:**
- If a take hits `2:56+`, shave 5s from the View Modes tour — **never** cut the live Split-Screen drag, the Live Webcam fog stress-test, or the live AWS Strands `@tool` trace + voice alert!
- Trim cleanly in QuickTime (`Cmd+T`) so the exported file is **`2:40 – 2:54`**.

---

## 3. Pre-Submission Checklist (Do Before 11:45 PM IST)

- [ ] **AWS Builder Center & SheerID Verification**
  - Confirm your **AWS Builder Center** profile is live and uses the same email as your Winter Hacks registration.
  - Verify **SheerID student verification** is completed (or confirmation email received).
- [ ] **Clean Public GitHub Repository Push**
  - Confirm zero secrets are tracked (`git status` clean, `.env` and `backend/.env` absent from `git ls-files`).
  - Push to a **Public** GitHub repository (when ready):
    ```bash
    gh repo create clearpath-winter-hacks --public --source=. --remote=origin --push
    ```
  - Open the GitHub URL in an **Incognito window** — verify all 4 screenshots in `README.md` and the Mermaid architecture diagram render cleanly.
- [ ] **YouTube Demo Video Verification**
  - Upload trimmed `< 2:55` video to YouTube as **Public** or **Unlisted** (*never* Private).
  - Test the YouTube link in an **Incognito browser window**: confirm 1080p HD playback, crisp microphone audio, audible spoken driver alert, and duration `< 3:00`.
- [ ] **Final Portal Submission**
  - Paste the Writeup (Section 1), Public GitHub URL, and YouTube URL into the Winter Hacks form.
  - Submit **at least 15 minutes before midnight IST** and save a screenshot of the submission confirmation!
