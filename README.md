<div align="center">

# ClearPath AI

### Real-Time 60 FPS Winter Fog Vision Cockpit & AWS Strands AI Fog Copilot

*Built for **Winter Hacks (Event 03 — Bharat Builds Tour)** · Theme: "Help someone get home through the fog"*

[![Winter Hacks · Bharat Builds Tour](https://img.shields.io/badge/Winter%20Hacks-Bharat%20Builds%20Tour-FF9900?style=for-the-badge&logo=amazonaws&logoColor=white)](https://community.aws)
[![AWS Strands Agents](https://img.shields.io/badge/AWS%20Strands%20Agents-v1.70.0-232F3E?style=for-the-badge&logo=amazonwebservices&logoColor=FF9900)](https://strandsagents.com)
[![Amazon Bedrock Nova](https://img.shields.io/badge/Amazon%20Bedrock-Nova%20Lite%20Ready-00A8E1?style=for-the-badge&logo=amazonaws&logoColor=white)](https://aws.amazon.com/bedrock/nova/)
[![WebGL2 60 FPS](https://img.shields.io/badge/Edge%20CV-60%20FPS%20WebGL2%20FP16-38BDF8?style=for-the-badge&logo=webgl&logoColor=white)](#measured-before-vs-after-benchmarks)
[![AWS SAM + Powertools](https://img.shields.io/badge/AWS%20SAM-Powertools%20v3.42-10B981?style=for-the-badge&logo=amazonaws&logoColor=white)](infrastructure/template.yaml)

**Demo Video (< 3 min):** [https://youtu.be/7Og6HaUbO0s](https://youtu.be/7Og6HaUbO0s)

</div>

---

**ClearPath AI** turns any standard smartphone, dashcam, or laptop camera into a **real-time atmospheric fog-clearing cockpit (`59–61 FPS`, `1.9–3.0 ms` on edge GPU)** paired with an **AWS Strands Agents AI Fog Copilot** that streams live multi-tool safety diagnostics, speaks hands-free **Indian English / Hindi (`en-IN` / `hi-IN`)** warnings via **Amazon Polly**, verifies vehicle recovery with **Amazon Rekognition**, and broadcasts crowdsourced **2-hour TTL Fog Patch Beacons** via **Amazon DynamoDB** & AWS SAM.

<p align="center">
  <img src="docs/cockpit-split-screen.png" alt="ClearPath AI minimal classic split-screen cockpit on real mountain-road heavy fog with live AWS Fog Assistant" width="100%" />
  <br />
  <em>Live 1440×900 cockpit (<code>Clear View</code> on real mountain-road heavy fog): Raw dense fog (left) vs. WebGL2 FP16 atmospheric restoration (right) revealing roadside forest & vehicles ahead with live telemetry (38 m · 48% Fog Density · 60 FPS · 2.7 ms), calm Advisory Card (<code>≤ 25 km/h</code>), Amazon Polly <code>Kajal</code> voice audio, and 4/4 AWS Strands <code>@tool</code> trace in the <code>Steps</code> tab.</em>
</p>

---

## Visual Walkthrough (4 Verified Cockpit Views)

| **Mode 2 · `Path Guide` (ADAS Lanes + Brake Saliency + `Proof` Tab)** | **Mode 3 · `Fog Map` (`1 − t(x)` Optical Veil + `Alerts` Tab)** |
| :---: | :---: |
| <img src="docs/clearpath-corridor.png" alt="Path Guide ADAS Corridor, Brake-Light Detection, and Live Amazon Rekognition Proof Tab" width="100%" /> | <img src="docs/fog-density-heatmap.png" alt="Fog Map Turbo Density Heatmap, Legend, and Live DynamoDB Alerts Tab" width="100%" /> |
| *Perspective drivable corridor guides (`15m`, `8m`) + brake-light detection on real mountain-road fog alongside live **Amazon Rekognition** `Proof` metrics (`+234%` visible road edges, `0.2%` clipping, newly recovered **`Car (+1)`**).* | *Live Turbo visualization of estimated optical attenuation `1 − t(x)` with slim `Clear 0% – Dense 100%` legend and live **`Alerts`** Fog Patch Beacons persisted in **Amazon DynamoDB (`2h TTL`)**.* |

<p align="center">
  <img src="docs/architecture-modal.png" alt="In-app How ClearPath Works with AWS 3-Column Editorial Modal" width="92%" />
  <br />
  <em>Built-in 1-click <code>How AWS Works</code> modal inspecting live Edge WebGL2, local AWS Open-Source (Strands + Powertools + SAM), and 1-env-var AWS Cloud capability states.</em>
</p>

---

## The Problem: Indian Winter Highway Fog

Every December–January across North India's Indo-Gangetic corridor — **Delhi-NCR, Yamuna Expressway (Greater Noida–Agra), Delhi–Meerut Expressway, NH-44 (Sonipat–Ambala–Ludhiana), and Agra–Lucknow Expressway** — radiative winter fog combines with PM2.5/PM10 aerosols to form sudden **< 50 m "fog walls"**:

- **National Scale (MoRTH):** Fog and misty weather drive **30,000+ road crashes annually in India** (e.g., **34,262 accidents, 14,583 fatalities, and 30,700+ injuries** in a single MoRTH annual report).
- **Braking-Distance Collapse:** Vehicles cruising at 70–90 km/h drop from 300 m to `< 50 m` visibility in seconds, triggering catastrophic multi-vehicle highway pileups before drivers can react.
- **Hardware Access Gap:** Thermal imaging and LiDAR ADAS suites cost ₹1–5+ lakh and only ship on luxury cars, while navigation apps report jams *after* a pileup has already occurred.

ClearPath maps live physics-derived visibility directly onto **official India Meteorological Department (IMD)** alert tiers:

| IMD Fog Category | Horizontal Visibility | HUD Alert Tier | Recommended Safe Speed |
| :--- | :---: | :---: | :---: |
| **Clear / Light Mist** | `≥ 1,000 m` | Emerald (`CLEAR`) | Posted limit (`≤ 80 km/h`) |
| **Shallow Fog** | `500 – 999 m` | Cyan (`SHALLOW`) | Caution · low beams (`≤ 70 km/h`) |
| **Moderate Fog** | `200 – 499 m` | Yellow (`MODERATE`) | Reduced speed (`≤ 50 km/h`) |
| **Dense Fog** | `50 – 199 m` | Orange (`DENSE`) | Fog lamps · 4s gap (`≤ 35 km/h`) |
| **Very Dense Fog** | **`< 50 m`** | **Crimson (`CRITICAL`)** | **Red Alert (`≤ 25 km/h` / pull off safely)** |

### Who It Is For

1. **Early-Morning & Night-Shift Commuters (Delhi-NCR / Expressways):** Cab drivers, hospital staff, and airport/BPO commuters driving budget cars at 5:30 AM across Yamuna Expressway or NH-44 with zero built-in ADAS.
2. **Two-Wheeler & Gig-Delivery Riders:** Riders exposed to freezing mist and oncoming high-beam glare who need **glare-safe amber contrast** and **hands-free spoken safety alerts** in Indian English or Hindi.
3. **Intercity Bus, Truck & Fleet Operators:** Commercial drivers navigating `< 50 m` fog banks who can tap once to broadcast a **2-hour TTL Fog Patch Beacon** warning downstream commuters kilometers behind.

---

## Measured Before-vs-After Benchmarks

All metrics below were live-captured in a real `1440×900` Chromium WebGL2 session (`ANGLE Metal Renderer: Apple M5`, `1280×720` highway stream) with zero console errors and zero frame drops:

### 1. Real Mountain-Road Heavy Fog (`dense-morning-fog.mp4` · Mode 1 `Clear View` & Mode 2 `Path Guide`)

| Metric | Raw Fog Input | ClearPath AI Output | Measured Delta / Status |
| :--- | :---: | :---: | :---: |
| **Edge GPU Throughput** | — | **`60–61 FPS`** (**`1.9–2.7 ms`**) | `WebGL2 FP16` real-time (<16.6 ms budget) |
| **Koschmieder Visibility ($V$)** | `36–41 m` | `36–41 m` *(live ROI transmission)* | **IMD `VERY_DENSE`** (`≤ 25 km/h` Red Alert) |
| **Fog Density Index (FDI)** | `46–49%` | Live `1 − t(x)` veil map | Quantified optical attenuation |
| **Visible Road Edges (Sobel)** | `8.5–9.1%` | **`27.4–28.4%`** | **`+201%` to `+234%` Edge Recovery** |
| **Amazon Rekognition A/B Proof** | `1 Car` (`Fog 99.5%`) | **`2 Cars`** (`Fog 85.3%`) | **Newly Recovered `Car (+1)`** after defogging |
| **Saturation Clip Guard ($\sigma_{\text{sat}}$)** | — | **`0.2–0.4%`** | **Artifact-Free** (`≤ 2.5%` Hautière limit) |
| **AWS Strands + Cloud Trace** | — | **`4 / 4 @tool` calls** | `2 cycles · 4 tools · 1349 ms` (live Rekognition, Polly `Kajal`, DynamoDB TTL) |

### 2. Night Fog & Oncoming High-Beam Glare (`night-fog-headlights.mp4` · Mode 4 `Night Safe`)

| Metric | Raw Night Glare | ClearPath `Night Safe` | Measured Delta / Status |
| :--- | :---: | :---: | :---: |
| **Edge GPU Throughput** | — | **`61 FPS`** (**`2.5 ms`**) | `WebGL2 FP16` zero-jitter rendering |
| **Koschmieder Visibility ($V$)** | `33 m` | `33 m` *(IMD `VERY_DENSE`)* | FDI `49.8%` |
| **Hautière Contrast / Edges** | `17.4%` edges | **`23.1%` edges** | **`+29%` Contrast** · LED high-beam glare rolled off |

---

## Hybrid Edge-to-AWS Architecture

**Core Systems Design Principle:** Life-safety dehazing **cannot** wait on cloud network round-trips — atmospheric scattering inversion runs on-device in **2.3–3.2 ms (`60 FPS`)**, while asynchronous multi-step hazard reasoning, multimodal vision verification, bilingual voice alerts, and crowdsourced corridor telemetry run through **AWS Strands Agents + AWS Lambda Powertools + AWS SAM**.

```mermaid
flowchart TB
  subgraph L1["Layer 1 — Edge Vision Engine (Browser · 60 FPS WebGL2 FP16 · 2.3–3.2 ms)"]
    IN["Video / Dashcam / Webcam + Volumetric Fog Injector"]
    DCP["Sky-Tolerant Dark Channel Prior + Fast Guided Filter"]
    HUD["Koschmieder Visibility (m) + Hautiere Blind Metrics + 4 View Modes"]
    ADAS["Clear-Path Corridor & Crimson Brake-Light Saliency"]
    IN --> DCP --> HUD --> ADAS
  end

  subgraph L2["Layer 2 — Mandatory AWS Open-Source Local Runtime (Zero-Cost Default)"]
    API["FastAPI + Mangum + Powertools for AWS Lambda (v3.42.1 Logger & EMF)"]
    STRANDS["AWS Strands Agents SDK (v1.70.0) — 4 Native @tool Functions"]
    T1["1. classify_imd_and_safe_speed()"]
    T2["2. benchmark_visibility_recovery()"]
    T3["3. prepare_voice_safety_alert()"]
    T4["4. publish_fog_hazard_beacon()"]
    OFFLINE["ClearPathOfflineModel + LocalJSONBeaconStore + Web Speech (en-IN / hi-IN)"]
    SAM["AWS SAM IaC (infrastructure/template.yaml — HTTP API v2 + ARM64 Lambda)"]
    API --> STRANDS
    STRANDS --> T1
    STRANDS --> T2
    STRANDS --> T3
    STRANDS --> T4
    STRANDS -. "Local OSS Fallback" .-> OFFLINE
    API -. "Same ASGI App" .-> SAM
  end

  subgraph L3["Layer 3 — 1-Env-Var AWS Cloud Upgrade (ap-south-1)"]
    BEDROCK["Amazon Bedrock Nova Lite (apac.amazon.nova-lite-v1:0)"]
    REK["Amazon Rekognition (Raw vs. Defogged DetectLabels A/B Proof)"]
    POLLY["Amazon Polly (Kajal Neural en-IN / hi-IN MP3 Audio)"]
    DDB["Amazon DynamoDB (FogBeaconsTable 2h TTL) + Private S3 (7d Lifecycle)"]
  end

  HUD -- "SSE Stream /api/copilot/analyze/stream + Telemetry & 640px Keyframes" --> API
  T1 -. "AWS_BEARER_TOKEN_BEDROCK or IAM" .-> BEDROCK
  T2 -. "AWS IAM" .-> REK
  T3 -. "AWS IAM" .-> POLLY
  T4 -. "AWS IAM / SAM Deploy" .-> DDB
```

> **Note on Strands Hygiene:** All 4 Copilot tools in [`backend/copilot/tools.py`](backend/copilot/tools.py) are implemented natively with `from strands import tool` on `strands-agents==1.70.0` (avoiding the deprecated `strands-agents-tools` package).

---

## 3-Command Quickstart (Runs in < 60 Seconds)

**Prerequisites:** Python `3.12+` ([`uv`](https://docs.astral.sh/uv/) recommended) and Node.js `20+`.

```bash
# 1. Install backend dependencies (AWS Strands Agents + Powertools + FastAPI)
cd backend && uv venv --python 3.12 && uv pip install -r requirements.txt && cd ..

# 2. Install frontend dependencies (React 19 + Vite 6 + Tailwind CSS v4)
cd frontend && npm install && cd ..

# 3. Launch full stack with automatic port-collision fallback
./start.sh
```

Open **`http://127.0.0.1:5173`** in Chrome, Edge, or Safari.

> **Bulletproof Port Auto-Fallback:** `./start.sh` checks whether port `8000` (backend) or `5173` (frontend) is already occupied on your machine. If port `8000` is busy, it automatically selects the next free port (`8010`, `8011`, …), exports `VITE_API_PROXY_TARGET` to [`frontend/vite.config.ts`](frontend/vite.config.ts), prints your live URLs plus active AWS capability status, and terminates both servers cleanly on `Ctrl+C`.

### Running Tests & Production Build

```bash
# Backend unit & SSE smoke tests (8 tests)
cd backend && .venv/bin/pytest -q

# Frontend TypeScript check & production bundle
cd frontend && npm run build
```

---

## AWS Activation Guide (Local OSS → Bedrock → Full Serverless Cloud)

ClearPath uses a **4-tier provider factory** ([`backend/copilot/model_factory.py`](backend/copilot/model_factory.py)) so it works out of the box with zero cloud keys and upgrades seamlessly via environment variables (`cp .env.example backend/.env`):

| Mode | Required Env Vars (`backend/.env`) | Active AWS Components |
| :--- | :--- | :--- |
| **1. Zero-Cost Local AWS OSS** *(Default)* | *(None required)* | `strands-agents==1.70.0` (`ClearPathOfflineModel` executing all 4 `@tool` calls), `aws-lambda-powertools==3.42.1` (JSON logs + CloudWatch EMF), `LocalJSONBeaconStore` (SAM-identical schema), Web Speech (`en-IN`/`hi-IN`) |
| **2. Fastest Cloud Upgrade (1 Env Var)** | `AWS_BEARER_TOKEN_BEDROCK=<key>`<br>`AWS_REGION=ap-south-1` | Everything above **+** live **Amazon Bedrock Converse API** (`apac.amazon.nova-lite-v1:0`) multimodal road-hazard vision |
| **3. Full AWS IAM Cloud** | `AWS_ACCESS_KEY_ID`<br>`AWS_SECRET_ACCESS_KEY`<br>`AWS_REGION=ap-south-1` | Everything above **+** **Amazon Rekognition** (Raw vs. Defogged object count A/B proof), **Amazon Polly** (`Kajal` Neural `en-IN`/`hi-IN` audio), **Amazon DynamoDB** (`BEACONS_TABLE_NAME`, 2h TTL) |
| **4. Serverless Production Deploy** | AWS SAM CLI (`sam build && sam deploy --guided`) | Deploys [`infrastructure/template.yaml`](infrastructure/template.yaml): HTTP API v2, ARM64 Python 3.12 Lambda (`lambda_handler.py` via Mangum), DynamoDB `FogBeaconsTable` (2h TTL), Private AES-256 S3 `SnapshotsBucket` (7d lifecycle), least-privilege IAM |

*(Optional local/third-party Strands providers — Gemini, OpenAI, or tool-capable Ollama — are also auto-detected in `model_factory.py` if configured.)*

---

## Keyboard Shortcuts & Interactive Features

| Key / Control | Action |
| :---: | :--- |
| **`1`** | **`Clear View`** — Sky-tolerant DCP + Fast Guided Filter atmospheric restoration |
| **`2`** | **`Path Guide`** — Dehazed frame + ADAS drivable lane corridor & crimson brake-light brackets |
| **`3`** | **`Fog Map`** — Turbo optical attenuation map `1 − t(x)` with slim `Clear 0% – Dense 100%` legend |
| **`4`** | **`Night Safe`** — Warm glare-safe night vision curve with oncoming headlight specular roll-off |
| **`Space`** | Play / Pause active highway clip (plus whisper-thin bottom scrub bar flush with video) |
| **`A`** / **`Auto-Slide`** | Toggle **`Auto-Slide`** — smoothly glides the split-screen divider across `0–100%` (double-click video to reset `50/50`) |
| **`M`** / **`Voice`** | Mute / Unmute spoken voice safety alerts (**`EN`** / **`HI`** switcher in top bar; **`Listen`** / **`Stop`** on Advisory Card) |
| **`Enter`** / **`Analyze Path`** | Trigger **`Analyze Path`** live AWS Strands SSE multi-tool run (auto-switches sidebar to **`Steps`**) |
| **`Esc`** / **`How AWS Works`** | Open / close the 3-column **`How AWS Works`** architecture modal |
| **`Fog Test`** / **`Webcam`** | Toggle **`Fog Test`** (auto-opens on **`Webcam`**) to inject forward Koschmieder volumetric fog (`0–95%`, **`Test Fog`** presets **`Off`** / **`Dense 55%`** / **`Whiteout 82%`**) indoors |
| **`Steps` / `Proof` / `Alerts`** | Segmented sidebar tabs inside **`AWS Fog Assistant`** for live Strands `@tool` trace, Before/After visibility proof, and 1-click **`Share Fog Alert`** corridor beacons |
| **Drag & Drop / `Upload`** | Drop any `.mp4`, `.webm`, `.mov`, `.jpg`, or `.png` foggy dashcam capture straight onto the viewport |
| **`Auto` (12s)** | Periodically streams live telemetry + frames to **`AWS Fog Assistant`** every 12 seconds |

---

## Repository Structure

```text
clearpath-winter-hacks/
├── frontend/                   # React 19 + TypeScript + Tailwind v4 + WebGL2 FP16 Vision Engine
│   ├── public/demos/           # Bundled 720p30 Mountain Fog (real dashcam) & Night Fog clips
│   ├── src/vision/             # Koschmieder DCP shaders, Fast Guided Filter, ADAS & metrics
│   ├── src/components/         # Minimal classic darkroom cockpit + How AWS Works modal
│   └── vite.config.ts          # Env-aware /api proxy (VITE_API_PROXY_TARGET)
├── backend/                    # FastAPI + AWS Strands Agents v1.70 + Powertools v3.42
│   ├── copilot/                # Agent runner, 4 native @tool functions, 4-tier model factory
│   ├── aws_services/           # Rekognition A/B proof, Polly Kajal TTS, DynamoDB/local store
│   ├── tests/                  # Automated smoke & SSE regression tests (8/8 passing)
│   ├── main.py                 # REST + SSE (/api/copilot/analyze/stream) + Powertools EMF
│   └── lambda_handler.py       # Mangum ASGI adapter for AWS Lambda deployment
├── infrastructure/
│   └── template.yaml           # Complete AWS SAM stack (HTTP API, Lambda, DynamoDB, S3, IAM)
├── docs/                       # Verified 1440×900 cockpit & architecture screenshots
├── scripts/                    # Synthetic winter highway fog generator
├── start.sh                    # 1-command launcher with automatic port-collision fallback
└── SUBMISSION_GUIDE.md         # Winter Hacks writeup, <2:50 demo cue card & checklist
```

---

## What's Next — Hardware + Sensor-Fusion Clear-View Reconstruction

Optical RGB cameras alone saturate in near-zero visibility (`< 20 m`), where extreme fog scatters nearly all returning road photons. Our next milestone pairs **ClearPath AI** with an affordable **edge hardware companion unit** built for everyday commuters and fleet vehicles:

- **Affordable Edge Sensor Pod:** An **ESP32 / Raspberry Pi / NVIDIA Jetson** unit combining a standard dashcam with **local atmospheric sensors** (humidity, temperature, ambient light) and **fog-penetrating distance sensors** (mmWave radar, ToF, or compact thermal modules).
- **Glare-Free Daytime-Clarity Reconstruction:** Fuses physical depth and atmospheric telemetry with incoming visual frames to reconstruct **glare-free, daytime-clarity road frames** — even in `< 20 m` whiteout conditions where optical RGB cameras alone saturate.
- **Geometry-Locked Safety (Zero Hallucinated Obstacles):** All reconstructed vehicles, pedestrians, and road boundaries stay strictly locked to measured physical sensor geometry so the display never hallucinates or hides real hazards.
- **Continuous Improvement on AWS:** Edge units feed anonymized telemetry and hard fog-edge cases through **AWS IoT Core → Amazon S3 → Amazon SageMaker** to continuously refine calibration and sensor-fusion reconstruction models across winter fog corridors.

---

<div align="center">
  <sub>Built for <strong>Winter Hacks · Bharat Builds Tour</strong> — helping every commuter make it home safely through the fog.</sub>
</div>
