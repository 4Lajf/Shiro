---
title: "{{title}}"
chapter: "01 - Architecture"
status: active
updated: "{{date}}"
---

> [[Shiru Wiki]] › **Architecture** › {{title}}

# {{title}}

> **Visual Map:** [[Shiru Architecture.canvas]]

Concise architectural overview of this subsystem, its boundaries, and its runtime invariants.

## Data Flow

```mermaid
flowchart LR
  A["Input<br/>Source"] --> B["Core<br/>Module"]
  B --> C["Output<br/>Surface"]
```

## Key Seams

| Component | Path | Responsibility |
| --- | --- | --- |
| Example | `common/modules/` | Describe responsibility |

---

| ← [[Previous]] | [[Shiru Wiki\|Wiki Index]] | [[Next]] → |
| :--- | :---: | ---: |
