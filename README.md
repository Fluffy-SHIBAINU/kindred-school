# Healthy Schools for Every Child - Protect Your Child

So someone acts before a kid gets sick, not after.

A map of Boston school buildings, and Massachusetts schools beside them. Green means the lines we can see are clear. Yellow is a still dot for a watch item. A moving icon is only a serious reading. A parent or a staff member can ask a bot to draft an alert, a letter, a committee note, or a repair request. Nothing is marked sent until a person clicks Approve.

Hackathon exercise. Public data, and a few simulated files that are labeled. Not Boston Public Schools policy. Not medical advice.

## Run

```bash
pip install -r requirements.txt
python server.py
```

Open http://127.0.0.1:8000

`PORT` changes the port. `XAI_API_KEY` turns on Grok for the draft wording (`XAI_MODEL` defaults to `grok-4`). With no key, the same buttons use a fixed template, so the demo still runs.

## Data

| What | Where it comes from | In this app |
|---|---|---|
| Classroom CO2, temperature, HVAC | [TerraBase](https://bostonschoolsiaq.terrabase.com/) public API | Cached in `web/schools.json`. **Refresh air** pulls the live API and keeps the cache if the pull fails. |
| Student asthma | MA DPH school-nurse file, in the [MassDEP Cumulative Impact Analysis](https://www.mass.gov/info-details/cumulative-impact-analysis-in-air-quality-permitting) workbook, updated Dec 5, 2025 | Real percents. State average 10.5%. |
| Drinking water | [BPS SY2025–26 fixture tables](https://www.bostonpublicschools.org/students-families/bps-water/boston-school-water-quality) | Eight schools transcribed. A table that exists but is not transcribed is not treated as a failure. |
| 2015 ventilation and air | BuildBPS public assessment | Real, and ten years old. |
| Enrollment | DESE, via the hackathon building file | Derived. |
| Boiler ratings and work orders | Hackathon `SIMULATED_` files | Simulated. Labeled on the card. Never a moving icon by themselves. |

The tier lines live in `web/thresholds.json`.

## How a draft gets out

```mermaid
flowchart LR
  map[Map] --> bot[Bot drafts from the school evidence]
  bot --> person[Person reads the draft]
  person -->|Approve| log[Audit log]
  person -->|Feedback| learn[Learning bot]
  learn --> pending[Pending change]
  pending -->|Approve| lines[thresholds.json]
  lines --> map
```

Approve writes a row in `data/healthy.sqlite` and marks the draft sent. Email and text are not sent. A child’s asthma note stays in the browser.

Mark heat or air **Wrong** twice and the learning bot proposes a looser line. Two **Needs edit** marks propose a new closing sentence. The proposal sits in **What the bots learned** until a person approves it. Approval rewrites `thresholds.json` and the map is scored again.

## Real and simulated

Real: TerraBase readings, the asthma file, the water numbers that were transcribed, the 2015 ratings, and the audit log of what a person approved.

Simulated: sending the email or the letter, facilities actually receiving the repair request, boiler ratings and work-order history, and any sentence Grok writes when `XAI_API_KEY` is set. The numbers inside those sentences still come from the evidence above.
