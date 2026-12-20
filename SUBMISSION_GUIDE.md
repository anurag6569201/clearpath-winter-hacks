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
- **60 FPS Edge Atmospheric Restoration (WebGL2 FP16):** Inverts the Koschmieder atmospheric scattering model using a Sky-Tolerant Dark Channel Prior and Fast Guided Filter directly on the client GPU (`2.3–3.2 ms` per 720p frame) with an interactive split-screen curtain (**`Auto-Slide`** hotkey `A`, double-click to reset `50/50`).
- **4 Driver View Modes (Hotkeys `1–4`):** (1) **`Clear View`** (Atmospheric Dehaze), (2) **`Path Guide`** (ADAS Lane Corridor & Crimson Brake-Light Saliency brackets), (3) **`Fog Map`** (Turbo `1 − t(x)` optical veil proving real transmission physics), and (4) **`Night Safe`** (glare-safe warm night curve with oncoming high-beam specular roll-off).
- **Physics-Grounded Live Telemetry & `Proof` Tab:** Computes live Koschmieder visibility in meters mapped to official **IMD India** fog tiers (Clear → Shallow → Moderate → Dense → Very Dense `< 50 m`), Fog Density (%), Hautière blind contrast recovery (+%), edge recovery, and saturation-clip guard (`σ_sat`).
- **4 Instant Input Sources:** Built-in **`Dawn Fog`** & **`Night Fog`** highway demos, drag-and-drop **`Upload`** (video/photo), and **`Webcam`** with a real-time **`Fog Test`** volumetric fog injector (`0–95%`, **`Off`** / **`Dense 55%`** / **`Whiteout 82%`**) so anyone can test fog clearing live indoors.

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
- **Night Fog Glare (Mode 4 `Night Safe`):** `60–61 FPS` (`2.5–3.2 ms`), Visibility `32–33 m`, FDI `49.8–50%`, `+28–29%` contrast (`17.4% → 23.1%` edges) with oncoming LED glare visibly suppressed.
```

---

## 2. Minute-by-Minute `<2:50` Demo Video Recording Cue Card

**Before You Hit Record (30-Second Setup):**
1. Run `./start.sh` in terminal (auto-handles port 8000 if busy, prints `http://127.0.0.1:5173`).
2. Open `http://127.0.0.1:5173` in **Chrome full-screen** (`1920×1080` or `1440×900`), hide bookmarks (`Cmd+Shift+B`), zoom `100%`.
3. Confirm **`Voice`** is ON (**`EN`**) in the top bar and your speaker/OBS audio captures spoken browser TTS clearly.
4. Drag the frosted split handle all the way right so the video opens on full thick raw fog (`100% Before`) — double-click the video anytime to snap cleanly back to `50/50`.
5. Keep OBS Studio or macOS Screen Recording (`Cmd+Shift+5`) ready with a visible timer.

| Time | Duration | Exact Clicks / Hotkeys | What to Say (Punchy, ~140 wpm) |
| :--- | :---: | :--- | :--- |
| **0:00 – 0:20** | 20s | Start on **`Dawn Fog`** with split dragged right (full raw dense white fog filling viewport). Point briefly at **`Visibility 21 m · Very Dense`** in the bottom metrics strip. | *"Every winter morning across Delhi-NCR and the Yamuna Expressway, sudden dense fog drops visibility below 50 meters — driving over 30,000 crashes a year in India. Luxury cars have lakh-rupee thermal radar, while everyday commuters and two-wheeler riders drive blind. This is **ClearPath AI** — a 60 FPS edge fog-clearing cockpit and AWS Strands AI Copilot that runs on any standard camera."* |
| **0:20 – 0:55** | 35s | Double-click video to snap **`50/50`**, drag the hairline **`<->`** handle smoothly left and right, then press **`A`** (**`Auto-Slide`**). Glance cursor over the borderless metrics strip (`Visibility 21 m`, `Fog Density 67%`, `Contrast +129%`, `Performance 60 FPS · 2.7 ms`). | *"Watch as I slide the ClearPath divider across this dense dawn highway clip. On the left is raw zero-visibility fog. On the right, our WebGL2 FP16 engine inverts the Koschmieder atmospheric scattering model in under 3 milliseconds at 60 frames per second — restoring vehicles, brake lights, and lane lines live. Below the controls, our telemetry strip computes Koschmieder visibility at 21 meters — an official IMD Very Dense alert — with 67% fog density and +129% Hautière contrast recovery."* |
| **0:55 – 1:25** | 30s | Press **`A`** (stop slide) → double-click for **`50/50`**.<br>• Press **`2`** (**`Path Guide`**) — pause 5s on lane corridor + crimson brake-light brackets.<br>• Press **`3`** (**`Fog Map`**) — pause 5s on Turbo `1 − t(x)` veil + slim `Clear 0% – Dense 100%` legend.<br>• Click **`Night Fog`** in top bar → press **`4`** (**`Night Safe`**) — pause 5s showing oncoming headlight glare suppressed.<br>• Click **`Webcam`** (auto-opens **`Fog Test`** drawer) → click **`Whiteout 82%`** preset → drag split slider across your live face/room! | *"ClearPath adapts to real winter hazards: Path Guide overlays a drivable lane corridor and brake-light distance brackets; Fog Map reveals our live optical-veil transmission heatmap proving real physics, not a contrast filter; and Night Safe rolls off blinding oncoming high-beams at 60 FPS. You can also upload any dashcam clip or test live on your webcam — here's my live camera with 82% simulated Koschmieder fog on the left, cleared live on the right."* |
| **1:25 – 2:15** | 50s | Click **`Dawn Fog`** → press **`1`** (**`Clear View`**) → double-click **`50/50`**.<br>• Press **`Enter`** (or click **`Analyze Path`** in **`AWS Fog Assistant`**).<br>• Watch the right rail auto-switch from **`Proof`** to **`Steps`** and stream all **4 live `@tool` rows** (`classify_imd_and_safe_speed`, `benchmark_visibility_recovery`, `prepare_voice_safety_alert`, `publish_fog_hazard_beacon`), and **pause 4–5 seconds so the spoken voice alert plays clearly** (or click **`Listen`** to replay).<br>• Click the **`Alerts`** tab → click **`Share Fog Alert`** — show the new live 2h TTL beacon appear.<br>• Click **`How AWS Works`** in the top-right bar (keep modal open ~8 seconds, then press **`Esc`**). | *"Now, where does AWS fit? We built a deliberate Edge-to-AWS hybrid stack. Pixel dehazing runs locally in under 3 milliseconds so drivers never wait on network latency. Alongside it, our **AWS Fog Assistant** powered by **AWS Strands Agents** runs 4 native `@tool` calls streamed live over SSE — classifying IMD risk and safe speed (`≤ 25 km/h`), benchmarking Hautière contrast recovery, preparing a hands-free voice warning..."* *(pause 4s while voice alert speaks aloud)* *"...and publishing crowdsourced Fog Patch Beacons. Under Alerts, one tap on Share Fog Alert logs a 2-hour TTL alert matching our AWS SAM DynamoDB schema to warn vehicles kilometers behind. Opening How AWS Works shows the full stack: AWS Strands SDK v1.70, Powertools EMF metrics, and AWS SAM locally — upgrading to Amazon Bedrock Nova Lite, Rekognition, and Polly Kajal with a single environment variable."* |
| **2:15 – 2:35** | 20s | Click the **`Proof`** tab in **`AWS Fog Assistant`** (`Visible Edges 11.7% → 33.6% (+187%)`, `RMS Contrast 0.10 → 0.23 (+130%)`, `Highlight Clipping 0.1% · Clean`). Optional: Alt-Tab 4s to `infrastructure/template.yaml` / `backend/copilot/tools.py`. | *"We don't guess whether restoration worked — the Proof tab measures every frame live: lifting visible road edges from 12% to 34% and more than doubling RMS contrast with just 0.1% highlight clipping. Everything — WebGL2 shaders, Strands agents, and AWS SAM infrastructure-as-code — is open source in our repository."* |
| **2:35 – 2:48** | 13s | Press **`A`** (**`Auto-Slide`**) on **`Dawn Fog`** **`Clear View`** (`50/50` gliding cleanly) for a crisp closing visual. | *"Zero extra hardware, 60 FPS fog vision on any camera, and an AWS Strands AI Copilot built for Indian winter highways. ClearPath helps everyone make it home safely through the fog. Thank you!"* |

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
