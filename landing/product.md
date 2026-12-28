# U-Vision

<!-- Written by site/landing.ts. While site/ exists, edit its sources and run `npm run landing` there. -->

## 한국어

**눈으로 하던 검사를, 기록이 남는 판정으로**

태블릿 카메라 하나로 시작하는 비전 검사. 부품을 올려놓으면 멈추는 순간 찍고, 직접 운영하는 비전 모델이 우리 기준대로 판정하고 기록합니다. 사진은 공장을 떠나지 않습니다.

### 누구의 어떤 일을 덜어 주나

- **검사 작업자** — 부품을 올려놓으면 멈추는 순간 찍고 판정합니다. 셔터를 누르거나 결과를 받아 적지 않아도 됩니다. <!-- claim: capture -->
- **검사 관리자** — 모호한 건만 골라 확인하고, 문제가 생긴 날의 사진과 근거를 날짜로 찾습니다. <!-- claim: review -->
- **전산 담당자** — 판정 결과를 서명이 붙은 알림으로 받아 MES 같은 현장 시스템에 잇습니다. <!-- claim: integrate -->

### 지금 되는 것

- 작업자는 부품을 올려놓기만 합니다. 움직임 감지와 흐린 사진 거르기는 태블릿 안에서 돌고, 결과는 멀리서도 보이는 크기로 나옵니다. 수동 셔터도 있습니다. <!-- claim: capture -->
- NG 는 긁힘·찍힘·변색처럼 시나리오에 정한 불량 유형으로 나눠 판정하고, 위치를 적은 소견을 붙입니다. <!-- claim: defect-type -->
- 비전 모델에 닿을 수 없으면 OK 를 내지 않고 «판정 불가 — 사람 확인»을 띄웁니다. <!-- claim: failclosed -->
- 작업자가 기대 품번을 넣고 찍으면 일치·불일치로 답합니다. 태블릿이 라벨의 바코드를 읽을 수 있으면 읽은 코드로 먼저 대조하고, 코드가 없으면 비전 모델이 기대 품번을 들고 확인합니다. <!-- claim: verify -->
- 캡처는 태블릿에 먼저 저장됩니다. 서버에 닿지 못하면 연결이 돌아왔을 때 찍은 순서대로 보내고, 같은 사진은 한 번만 판정됩니다. 기록에는 실제 촬영 시각이 남습니다. <!-- claim: offline -->
- 날짜와 시나리오로 결과를 찾습니다. 모호한 건만 사람이 봅니다 — 비전 모델과 전용 모델의 답이 다르거나 확신이 낮은 건만 검토 목록에 올라오고, 사람이 OK·NG 를 확정합니다. <!-- claim: review -->
- 하루 요약과 불량 유형별 건수를 보고, 결과를 CSV 로 내려받습니다. <!-- claim: export -->
- 첫날은 비전 모델이 판정합니다. 사람이 확인한 사진이 유형마다 모이면 콘솔이 그 라인 전용 모델을 만들 때가 됐다고 알리고, 학습에 쓸 사진도 정해진 기준대로 골라 묶어 줍니다. <!-- claim: readiness -->
- 전용 모델은 비전 모델과 나란히 판정하고, 둘의 답이 다르면 검토 목록에 올립니다. <!-- claim: crosscheck -->
- 처음에는 병행 가동입니다 — 전용 모델은 기록만 하는 단계에서 시작해, 실력을 보인 만큼 관리자가 한 단계씩 판정을 넘깁니다. 틀리기 시작하면 시스템이 자동으로 한 단계 내립니다. <!-- claim: authority -->
- 판정 결과는 나오는 즉시 MES 같은 현장 시스템으로 전해지고, 위조를 막는 서명이 붙습니다. 연동 방법이 문서로 공개되어 있어 전산 담당자가 바로 이을 수 있습니다. <!-- claim: integrate -->

### 아직 되지 않는 것 (만드는 중)

- 사람이 확정한 사례를 기억해, 비슷한 건은 모델 학습을 기다리지 않고 바로 판정하도록 만들고 있습니다. <!-- claim: memory -->
- 정지 사진 검사를 넘어, 라인 위 고정 카메라 영상에서도 같은 방식으로 판정하고 기록하도록 만들고 있습니다. 화재·연기 조기경보도 같은 길에 있습니다. <!-- claim: scenarios -->
- 영상은 라인 옆 엣지 장치가 처리하게 됩니다. 서버로는 판정할 사건과 잘라 낸 사진만 보내고, 연결이 끊기면 장치에 쌓았다가 다시 보냅니다. <!-- claim: edge -->
- 수량 세기 — 컨베이어의 물건이 통과선을 지날 때마다 세어 작업지시 계획과 나란히 보여 주게 됩니다. 겹쳐 지나간 건은 다시 확인합니다. <!-- claim: scenario-counting -->
- 안전모 착용 감시 — 감시 구역 안 작업자의 안전모 착용을 보게 됩니다. 한 장면이 아니라 몇 초간 이어질 때만 알리고, 얼굴은 판정하지 않습니다. <!-- claim: scenario-safety -->
- 이상 감지 — 불량 사진이 없어도 시작할 수 있게 됩니다. 정상 사진만으로 다른 곳을 찾아 표시하고, 비전 모델이 무엇이 다른지 설명합니다. <!-- claim: scenario-anomaly -->
- MES 에서 작업지시·로트·기대 품번을 받아 오투입 확인에 바로 쓰도록 만들고 있습니다. <!-- claim: mes-in -->
- 결과를 MQTT 와 OPC UA 로도 내보내도록 만들고 있습니다. <!-- claim: industrial-protocols -->

화면 이미지는 모두 연출한 화면입니다. 고객 현장의 사진이 아닙니다.

### 링크

- 저장소: https://github.com/iyulab/U-Vision
- 설치 · 사용 문서: https://github.com/iyulab/U-Vision#readme
- API 문서(OpenAPI): https://github.com/iyulab/U-Vision/blob/main/server/openapi/u-vision.json
- NuGet 패키지: https://www.nuget.org/packages/UVision.Hosting

AGPL-3.0 오픈소스 — AGPL 조건으로 쓰기 어려운 조직에는 상용 라이선스를 드립니다. <!-- claim: license -->

## English

**Turn inspection by eye into decisions you can look up**

Vision inspection that starts with one tablet camera. Set a part down and it shoots the moment the part holds still; a vision model you run judges it against your criteria and keeps the record. Images stay in the plant.

### Whose work it takes over

- **The inspector** — Set the part down and it shoots and judges the moment the part holds still. No shutter to press, no result to write down. <!-- claim: capture -->
- **The supervisor** — Looks only at the unclear cases, and finds the images and reasons of a bad day by date. <!-- claim: review -->
- **The IT staff** — Receives each decision as a signed notification and connects it to plant systems such as an MES. <!-- claim: integrate -->

### What works today

- The operator only sets the part down. Motion detection and blur rejection run on the tablet, and the result is shown large enough to read from across the station. A manual shutter is there too. <!-- claim: capture -->
- An NG is sorted into the defect types the scenario declares — scratch, dent, discoloration — with a finding that says where. <!-- claim: defect-type -->
- When the vision model cannot be reached it does not fall back to OK; it shows "unable to decide — check by hand". <!-- claim: failclosed -->
- The operator enters the expected part number and the capture is answered as a match or a mismatch. When the tablet can read the label's barcode the code is compared first; without one, the vision model checks the part against the number. <!-- claim: verify -->
- Captures are saved on the tablet first. Those that cannot reach the server are sent in the order taken once it is back, each judged only once, and the record keeps the time they were taken. <!-- claim: offline -->
- Find results by date and scenario. Only the unclear cases reach a person: the review list holds only the items where the vision model and the dedicated model disagree, or confidence is low, and a person settles OK or NG there. <!-- claim: review -->
- See the day's summary and counts by defect type, and download results as CSV. <!-- claim: export -->
- On day one the vision model judges. Once enough human-confirmed images of each type are in, the console says it is time to build a model dedicated to the line, and picks out and bundles the images to train it on by a set rule. <!-- claim: readiness -->
- The dedicated model judges alongside the vision model, and disagreements go to the review list. <!-- claim: crosscheck -->
- It starts out running in parallel, recorded only; as its record earns it, a supervisor moves judgment over to it one stage at a time. When it starts to miss, the system steps it down on its own. <!-- claim: authority -->
- Each decision is passed to plant systems such as an MES the moment it is made, signed so it cannot be forged. How to connect is documented in the open, so your IT staff can wire it up directly. <!-- claim: integrate -->

### What does not work yet (being built)

- We are building a memory of confirmed cases, so similar parts are judged at once without waiting for training. <!-- claim: memory -->
- Beyond still images, we are building the same judge-and-record loop for fixed cameras watching the line. Early fire and smoke warning is on the same path. <!-- claim: scenarios -->
- Video will be processed by an edge device beside the line, which sends the server only the events to judge and the crops that go with them, holding them while the connection is down. <!-- claim: edge -->
- Counting — It will count items as they cross a line on the conveyor, beside the work order's plan. Items that pass overlapped are checked again. <!-- claim: scenario-counting -->
- Hard-hat watch — It will watch for hard hats on workers inside a zone, alerting only when a miss lasts several seconds, not on a single frame, and never judging faces. <!-- claim: scenario-safety -->
- Anomaly detection — It will start without any defect images, marking where a part differs from normal ones while the vision model explains what is different. <!-- claim: scenario-anomaly -->
- We are building intake of work orders, lots and expected part numbers from the MES, for the wrong-part check to use directly. <!-- claim: mes-in -->
- We are building MQTT and OPC UA output for results. <!-- claim: industrial-protocols -->

Every screen image is staged. None is a photo from a customer site.

### Links

- Repository: https://github.com/iyulab/U-Vision
- Install and use: https://github.com/iyulab/U-Vision#readme
- API document (OpenAPI): https://github.com/iyulab/U-Vision/blob/main/server/openapi/u-vision.json
- NuGet package: https://www.nuget.org/packages/UVision.Hosting

Open source under AGPL-3.0 — a commercial license for organizations that cannot adopt AGPL terms. <!-- claim: license -->
