# Inventory Command Center User Guide

Audience: Inventory planning, supply chain planning, replenishment, fulfillment, and execution teams.

Purpose: This guide explains how to use the Inventory Command Center end to end: how to upload data, read the morning briefing, validate recommendations, approve or drop actions, build an execution plan, track outcomes, and use the analytics screens. It also documents the planning logic, calculations, metrics, limitations, and practical review checks a planner should use before acting.

This guide is written for two groups:

- New planners who need a quick path from "what is this tool?" to "I can run the daily planning cycle."
- Experienced planners who need a reliable manual for formulas, controls, edge cases, and recommendation validation.

---

## 1. What The Tool Does

The Inventory Command Center turns inventory, forecast, network, and supply-pipeline CSVs into a daily planning workbench.

At a high level, it answers:

1. Where are we understocked, overstocked, or healthy?
2. Which SKU-node positions need action today?
3. Should we transfer, raise a PO, schedule an existing PO, bridge with transfer plus PO, redeploy excess, liquidate, or do nothing?
4. Which recommendations are high confidence, low confidence, or blocked by data quality?
5. What is the projected service impact in cluster and zone terms?
6. What plan should be exported for execution?
7. What happened after execution, and where did plans fail?

The important mental model:

- The recommendation engine is deterministic. It computes stock positions, bands, fulfillment, transfer recommendations, actions, insights, and metrics from uploaded data.
- The LLM is an annotator. It can generate business reasoning, explain rejected sources, chat about loaded recommendations, or add extra insights. It does not create the core numbers.
- The app persists each run to MongoDB so the latest run can be opened later without re-uploading files.

---

## 2. Daily Planning Workflow

Use this as the standard operating rhythm.

### Morning start

1. Open the app.
2. Start on `Briefing`.
3. Check the persistent top strip:
   - `Cluster Fulfillment`
   - `Zonal Fulfillment`
   - target reference of 95%
4. Check health tiles:
   - Availability vs Norm
   - Critical below Safety Stock
   - Excess Value
   - Cluster Fulfillment
   - Zonal Fulfillment
5. Use global filters if needed:
   - Business Unit
   - Vertical
   - Category
   - Seller Type
   - Zone

### If no run exists, or data changed

1. Go to `Data & Run`.
2. Upload the five required CSVs.
3. Upload optional advanced CSVs when available.
4. Review validation and reconciliation messages.
5. Click `Generate Recommendations`.
6. After completion, the app returns to `Briefing`.

### Prioritize action

1. Go to `Action Center`.
2. Start with `Critical Review` for below-safety-stock rows.
3. Review `Replenish` rows next.
4. Use `Auto-pilot` only to stage eligible low-risk actions. Execution is still disabled/deferred.
5. Expand important rows to inspect the grounded DecisionBrief.
6. Approve, drop, stage, or export actions.

### Review excess

1. Go to `Excess Radar`.
2. Start at `norm x2`.
3. Review rows sorted by tied-up value.
4. Decide whether to redeploy, hold, or liquidate.

### Validate transfer recommendations

1. Go to `Recommendations`.
2. Review highest priority transfers.
3. Check DOH before and after, source DOH after transfer, transfer cost, net benefit, and alternative candidates.
4. Use `Why not other sources?` where available.
5. Generate reasoning only when the structured numbers are not enough.
6. Approve or reject transfer recommendations.

### Build and export plan

1. Go to `Optimized Plan`.
2. Click `Build Optimized Plan`.
3. Export plan lines with `plan_line_uid`.
4. Use those IDs in execution tracking.

### Track execution

1. Go to `Control Tower`.
2. Upload execution outcomes after dispatch/receipt.
3. Review:
   - approved not released
   - released not received
   - source stockouts caused
   - destination stockouts observed
   - excess after 7 days

### Learn and compare

1. Use `History` to view old runs.
2. Use `Compare` to inspect changes between runs.
3. Use `Pivot Builder` and `Visualizations` for analysis and team reporting.

---

## 3. Navigation Map

The left sidebar has three groups.

### Command Center

- `Briefing`: Morning situation view for the latest run.
- `Action Center`: Action worklist for critical, replenish, and PO-review rows.
- `Excess Radar`: Overstock, tied-up capital, and redeployment review.
- `Network Map`: Two-tier topology and transfer flow view.
- `Control Tower`: Post-decision execution metrics and outcome upload.

### Planning

- `Data & Run`: Upload CSVs and generate a run.
- `Recommendations`: Transfer recommendation table, reasoning, approval, insights.
- `Scenarios`: Clone a run into a simple what-if scenario.
- `Optimized Plan`: Build and export executable plan lines.

### Analytics

- `Visualizations`: DOH burn projection, SKU health heatmap, network flow map.
- `Pivot Builder`: Configurable pivot table with optional AI-assisted setup.
- `History`: List prior runs.
- `Compare`: Compare recommendation changes between two runs.

---

## 4. Shared Controls

### Sidebar expand/collapse

The chevron button at the top of the sidebar expands labels or collapses to icons. It does not affect data.

### Persistent fulfillment strip

Shown in the top bar when a current run is loaded.

- `Cluster Fulfillment`: Demand fulfilled by the same cluster's stock.
- `Zonal Fulfillment`: Demand fulfilled inside the same zone, including deep reserve support.
- `/ 95%`: target reference line.

Use these as north-star service metrics. If either is below target, drill into Briefing, Action Center, and Network Map.

### Sample Data toggle

Loads a small demo dataset for exploring the classic recommendations experience. It may not populate every command-center metric because command-center views depend on persisted NodeState rows.

### Model selector

Controls which OpenRouter model is used for LLM features:

- Claude 3.5 Haiku: fast.
- Kimi K2.6: more capable.
- GPT-4o Mini: lower cost.

The selector affects reasoning, insight flagging, chat, pivot generation, and rejected-source explanations. It does not change deterministic recommendation math.

### Global filter bar

Shown on command-center screens:

- Briefing
- Action Center
- Excess Radar
- Network Map

Filters are derived from loaded rows. Missing dimensions are hidden, not faked.

Available filters:

- Business Unit
- Vertical
- Category
- Seller Type
- Zone

Rows with an unknown dimension pass through a filter rather than being silently removed.

---

## 5. Required Input Files

The tool requires five core CSVs.

| File | Required columns | Purpose |
|---|---|---|
| `cluster_definition.csv` | `node_id`, `node_name`, `node_type`, `cluster_id` | Defines the network nodes and clusters. Optional `latitude`, `longitude`, `zone`, `tier`, `parent_node_id` improve maps and fulfillment metrics. |
| `inventory_snapshot.csv` | `node_id`, `sku`, `current_stock` | On-hand stock at each SKU-node before pipeline supply is folded in. |
| `holding_norms.csv` | `node_id`, `sku`, `min_doh` | Minimum days-on-hand target. Also used as reorder norm. |
| `demand_forecast.csv` | `node_id`, `sku`, `date`, `forecast_qty` | Demand forecast over the planning horizon. Average daily demand is computed from this. |
| `lead_times.csv` | `source_node_id`, `dest_node_id`, `lead_time_days` | Transfer lane lead times. Missing lane means a source cannot be used for that destination. |

Upload rules:

- File headers are lowercased internally.
- Files must be `.csv`.
- The parser is simple comma-separated parsing. Avoid embedded commas inside fields.
- Required-column validation happens before generation.

---

## 6. Optional Advanced Input Files

Advanced files are optional. Blank optional values usually mean "unknown", not zero.

### `scheduled_pos.csv`

Required when uploaded: `po_id`, `node_id`, `sku`, `qty`, `appointment_date`.

Purpose:

- Adds scheduled inbound supply into effective stock.
- Creates expedite alternatives when eligible.

Optional columns:

- `vendor_id`
- `status`
- `expedite_eligible`
- `expedite_lead_days`
- `expedite_cost_per_unit`

Notes:

- Blank status is treated as open.
- Scheduled POs count as effective supply if they fall inside the forecast horizon.

### `in_transit_transfers.csv`

Required when uploaded: `transfer_id`, `dest_node_id`, `sku`, `qty`, `expected_arrival_date`.

Purpose:

- Adds transfer-in supply into effective stock.
- Can link back to prior plan lines with `linked_plan_line_uid`.

Optional columns:

- `source_node_id`
- `status`
- `linked_plan_line_uid`

### `adjustment_assumptions.csv`

Columns:

- `scope_type`
- `node_id`
- `sku`
- `category`
- `return_pct`
- `cancellation_pct`
- `return_qty`
- `cancellation_qty`
- `start_date`
- `end_date`

Purpose:

- Adjusts forecast demand for cancellations.
- Adds expected sellable stock for returns.

Scope precedence:

1. `node_sku`
2. `node_category`
3. `sku`
4. `category`
5. `node`
6. `global`

If both percent and quantity are provided for the same adjustment, quantity wins.

### `sku_economics.csv`

Required when uploaded: `sku`.

Purpose:

- Computes GMV protected, margin saved, transfer cost economics, net benefit, vendor replenishment alternatives, and action economic gates.

Optional columns:

- `category`
- `asp`
- `margin_pct`
- `pack_size`
- `moq`
- `vendor_id`
- `vendor_lead_days`
- `vendor_cost_per_unit`

Important:

- Missing ASP means GMV protected and value metrics are degraded.
- Missing margin means net benefit and transfer-vs-buy gating are degraded.
- Missing vendor lead days disables vendor replenishment alternatives.
- Blank `pack_size` defaults to 1.
- Blank `moq` defaults to 0.

### `warehouse_capacity.csv`

Required when uploaded: `node_id`, `date`, and at least one of `outbound_capacity_units` or `inbound_capacity_units`.

Purpose:

- Raises capacity-block insights when recommendations exceed capacity.

Current limitation:

- Capacity can flag issues and appear in insights. The full inbound capacity scheduling screen is deferred.

### `category_mix_constraints.csv`

Required when uploaded:

- `node_id`
- `period_type`
- `period_start`
- `category`
- `direction`
- at least one of `min_pct`, `max_pct`, `max_units`

Purpose:

- Stores category mix constraints for future constrained planning.

Current limitation:

- The local fallback optimized plan is ranked, not a full mix-constrained solver.

### `lane_overrides.csv`

Required when uploaded: `source_node_id`, `dest_node_id`, and at least one override.

Optional override columns:

- `cost_per_unit`
- `lane_capacity_units`
- `is_closed`
- `lead_time_days_override`

Purpose:

- Changes lane cost.
- Caps lane capacity.
- Closes lanes.
- Overrides lead time.

Defaults:

- Intra-cluster transfer cost defaults to Rs. 4 per unit.
- Inter-cluster transfer cost defaults to Rs. 8 per unit.
- Missing override means the core lead-time file applies.

### `sku_master.csv`

Required when uploaded: `sku`.

Purpose:

- Adds planning dimensions for filtering and rollups.

Optional columns:

- `bu`
- `vertical`
- `category`
- `seller_type`
- `seller_id`
- `brand`
- `description`

Notes:

- `sku_master` is canonical for dimensions.
- Category can fall back to `sku_economics.category`.
- SKUs absent from `sku_master` are bucketed as `Unmapped`.

### `safety_stock.csv`

Required when uploaded: `node_id`, `sku`, `safety_stock_days`.

Purpose:

- Sets the Critical floor in days of cover.
- Safety stock units = `safety_stock_days x average daily demand`.

Important:

- Current code fallback when a safety-stock row is missing: safety stock days = `0.5 x min_doh`.
- This allows separate Critical and Replenish bands even without an explicit safety-stock file.

### `open_pos.csv`

Required when uploaded: `po_id`, `node_id`, `sku`, `qty`.

Purpose:

- Represents non-cancelled purchase orders that exist but are not yet scheduled.
- Drives the `Schedule appointment` vs `Raise PO` action decision.

Optional columns:

- `raised_date`
- `vendor_id`
- `status`

Notes:

- Cancelled/canceled rows are ignored.
- Open POs do not count as effective stock because no appointment is booked.

### `execution_outcomes.csv`

Uploaded from `Control Tower`, not `Data & Run`.

Required: `plan_line_uid`.

Optional columns:

- `external_transfer_id`
- `actual_dispatch_date`
- `actual_arrival_date`
- `executed_qty`
- `received_qty`
- `dest_stockout_flag`
- `source_stockout_flag`
- `excess_qty_after_7d`
- `actual_gmv_protected`
- `notes`

Purpose:

- Links execution results back to optimized plan lines.
- Powers post-execution metrics.

---

## 7. Data & Run Screen

Use this screen to create a new planning run.

### Summary cards

| Card | Meaning |
|---|---|
| `Last Run` | Date of the latest saved run. |
| `Recommendations` | Number of recommendations in the latest run. |
| `Insights` | Number of exceptions/insights in the latest run. |
| `Runs This Week` | Count of runs generated in the last 7 days. |

### Upload CSV Files card

This card contains the five required file drop zones.

Buttons and links:

- `Download Samples`: Downloads sample CSVs from `public/samples`.
- `V2 Input Guide`: Downloads the built-in advanced input guide.
- `V2 Templates`: Downloads optional advanced CSV templates.

Drop zones:

- Click a drop zone to browse for a file.
- Drag and drop a CSV file.
- Green valid state means required columns were found.
- Red error state means file type or required columns failed validation.
- The `X` on a loaded file removes it.

### Advanced Inputs card

Contains optional file drop zones:

- Scheduled POs
- In-Transit Transfers
- Returns & Cancellations
- SKU Economics
- Warehouse Capacity
- Category Mix Constraints
- Lane Overrides
- SKU Master
- Safety Stock
- Open POs

The badge shows how many advanced files were uploaded.

### Data Quality Summary

Appears when advanced input normalization raises issues.

Issue levels:

- `error`: Row skipped because required values are missing or invalid.
- `warning`: Row is usable but some calculation is degraded.
- `insight`: Business or data-quality condition should be visible to the planner.

### Generate Recommendations button

Enabled when all required CSVs are valid and no advanced file has a fatal validation state.

When clicked, the app:

1. Parses CSVs in the browser.
2. Normalizes optional V2 inputs.
3. Detects data-quality flags.
4. Builds effective inputs.
5. Runs the deterministic transfer recommender.
6. Computes fulfillment and NodeState rows.
7. Saves run, recommendations, insights, candidates, and NodeState rows.
8. Returns to `Briefing`.

### Progress card

Shows:

- Parsing and validating data
- Projecting inventory, alternatives, and insights
- Saving V2 run outputs
- Preparing review screens
- Complete

### Master-Data Reconciliation

Appears after a completed run.

Checks:

- `Unmapped SKUs`: SKUs in inventory/forecast but missing from `sku_master`.
- `Missing hierarchy`: Nodes missing zone, tier, or parent.
- `Missing economics`: SKUs missing `sku_economics`.
- `Orphaned lanes`: Lead-time lanes where source or destination is not in `cluster_definition`.

Planner use:

- Fix unmapped SKUs before using BU/vertical/category rollups as official numbers.
- Fix missing hierarchy before trusting cluster/zonal fulfillment as final.
- Fix missing economics before using GMV, margin, net benefit, or transfer-vs-buy economics.
- Fix orphaned lanes before investigating "no feasible source" exceptions.

---

## 8. Briefing Screen

Briefing is the default landing page and morning cockpit.

### Empty state

If no run exists, the screen shows a `No run yet` message and a `Go to Data & Run` button.

### Legacy run banner

If the selected/latest run predates the current command-center engine, the banner tells you to re-run in `Data & Run`. Legacy rows may lack band/action fields.

### Health tiles

| Tile | Meaning | How to use |
|---|---|---|
| `Availability vs Norm` | Norm-weighted availability percentage. Filter-aware when filters are active. | If low, inspect Action Center and Network Map. |
| `Critical (below SS)` | Count of SKU-node rows below safety stock. Subtext includes replenish count and risk value. | Start Critical Review immediately. |
| `Excess Value` | Capital tied up in excess rows. | Drill into Excess Radar. |
| `Cluster Fulfillment` | Demand fulfilled from same-cluster stock. Shows delta vs previous run when available. | Main local availability service metric. |
| `Zonal Fulfillment` | Demand fulfilled from same zone, including deep reserve. Shows delta vs previous run when available. | Main zone-level service metric. |

Health coloring:

- Green: at least 95%.
- Amber: 80% to 94.9%.
- Red: below 80%.

### Hierarchy-derived warning

If zone/tier/parent hierarchy was missing and derived from available fields, the screen warns that fulfillment metrics are best-effort.

### Today's Action Queue

Clickable rows:

- `Transfers recommended`: Opens Action Center.
- `POs to plan`: Opens Action Center. Count is based on recommendations with vendor replenishment candidates.
- `No feasible source`: Opens Action Center.
- `Circular-risk flags`: Opens Recommendations.

### Inbound Today

Current state: preview placeholder. Pipeline inputs are consumed by the engine, but inbound appointments and receiving capacity are not yet persisted for the full morning view.

Use scheduled POs and in-transit uploads to improve the engine even though the full inbound screen is deferred.

### Availability vs Norm - Zone x Tier

Shows a zone-by-tier heatmap:

- Rows: zones.
- Columns: deep and forward tiers.
- Cell values: norm-weighted availability.
- Right column: zonal fulfillment.

Use it to see whether problems are concentrated in deep reserves, forward nodes, or a specific zone.

### Loss Attribution

Explains why demand was missed using current deterministic data.

Drivers:

- `No feasible source`
- `Lane closed / vendor unavailable`
- `Capacity block`
- `PO pending / not scheduled`
- `Other / unattributed`

Metrics:

- total shortfall units
- total value at risk
- units and value per driver
- percentage of total miss
- affected SKU-node count

Limitation:

- Forecast error and promise-engine loss require execution history and are not fully attributed from a single snapshot.

### Top Exceptions Needing a Decision

Shows the top 10 exceptions sorted by severity.

Columns:

- SKU
- Node
- Type
- Severity
- Why

Button:

- `Open Action Center`: jumps to action review.

---

## 9. Action Center

Action Center is the main planner worklist. It turns stock positions into recommended actions.

### Header counts

Shows:

- critical count
- replenish count
- auto-pilot-eligible count
- total action count

### PO review selector

Options:

- Daily
- Weekly
- Fortnightly
- Monthly

This changes `review_freq_days`, which changes the order-up-to level:

`S = (norm_days + review_freq_days) x average_daily_demand`

Changing this recomputes actions live in the table. It does not re-run the engine or persist changes by itself.

### Workflow buttons

#### Auto-pilot

Stages actions that are:

- auto-execute eligible
- not requiring approval
- confidence is absent or at least 50%

Execution is deferred. This workflow stages items for an automation queue but does not execute them.

#### Critical Review

Contains rows requiring approval, typically below safety stock.

Use for:

- human-in-the-loop review
- approval or drop decisions on high urgency items

#### Analyse

Contains all recommended actions.

Use for:

- broad review
- bulk approve/drop
- action queue grooming

### Smart filters

| Filter | Values |
|---|---|
| Band | All, Critical, Replenish, Healthy |
| Action | Actions present in the current data |
| Status | All, Pending, Approved, Dropped, Staged |

`Clear` resets smart filters.

### Excess link

`Excess -> Excess Radar` jumps to the overstock screen. Excess rows are intentionally handled outside Action Center.

### Bulk bar

Controls:

- selected count
- `Approve`: marks selected rows approved in local UI state.
- `Drop`: marks selected rows dropped in local UI state.
- `Stage`: adds selected rows to the staged tray.
- `Unstage`: removes selected rows from staged state.
- `Export`: downloads current filtered action rows as `action_center.csv`.

Important:

- In Action Center, approve/drop/stage state is mostly UI workflow state. Per-row approve/drop with a linked recommendation can also update the recommendation record with disposition reason.

### Staged tray

Appears when at least one row is staged.

Shows:

- number staged
- grouped counts and quantities by action type

Controls:

- `Export queue`: downloads staged actions as CSV.
- `Unstage all`: clears the staged tray.
- `Execute (deferred)`: disabled. Automated execution is not active.

### Main table columns

| Column | Meaning |
|---|---|
| Checkbox | Select row for bulk action. |
| Expand arrow | Opens the row detail and DecisionBrief. |
| SKU | SKU code. |
| Node | Destination/current node. |
| Band | Critical, Replenish, or Healthy. |
| Eff / SS / Norm | Effective stock, safety-stock units, norm units. |
| Nat. cover | National cover days for the SKU. Green means national sufficient. |
| Recommended Action | Deterministic action and quantity. Critical rows show an approval badge. |
| Rev@Risk | Risk value from shortfall x ASP. |
| Conf. | Recommendation confidence, if a linked transfer recommendation exists. |
| Disposition | Approve/Drop buttons or current status badge with undo. |

All sortable columns show sort icons.

### Row expansion

Expanded rows show:

- Recommended rationale from the deterministic action planner.
- DecisionBrief when a transfer recommendation exists.
- Message if no transfer DecisionBrief exists because the action is PO/appointment-side.

### DecisionBrief details

The DecisionBrief is the grounded explanation object.

It includes:

- destination SKU-node input snapshot
- chosen action
- drivers
- binding constraint
- alternatives considered
- confidence factors
- rejected source summary

Use it as the primary audit artifact before relying on LLM prose.

### Approve/Drop reason modal

When approving or dropping a row, a modal may ask why.

Approve reasons:

- Agree with recommendation
- Cost is acceptable
- Overriding for priority

Drop reasons:

- Transfer cost too high
- Not operationally feasible
- Situation resolved
- Input data is incorrect
- Will handle manually

Additional note is optional.

These reasons are stored on the linked recommendation where available and are intended to support the learning loop.

---

## 10. Excess Radar

Excess Radar reviews overstock rows.

### Header

Shows:

- overstock SKU-node count
- capital tied up
- count by disposition:
  - redeploy
  - hold
  - liquidate

### Threshold selector

Options:

- `norm x2`
- `norm x3`
- `norm x4`

Default band threshold is `norm x2`. Increasing the threshold shows only more severe excess.

### Table columns

| Column | Meaning |
|---|---|
| SKU | SKU in excess. |
| Node | Node holding excess. |
| Zone / Tier | Network hierarchy location. |
| DOH | Projected days-on-hand. |
| Excess Qty | Stock above norm. |
| Rs. Tied | Excess value. |
| Disposition | Redeploy, Hold, or Liquidate. |
| Redeploy -> | Reachable target nodes or why not redeployable. |

### Disposition logic

`Redeploy`:

- Same-SKU shortfall exists and is reachable under hierarchy rules.

`Hold`:

- Same-SKU shortfall exists somewhere, but the source cannot serve it under hierarchy rules.

`Liquidate`:

- No same-SKU shortfall exists in the network.

Hierarchy rules used:

- Deep reserve can serve forward clusters within its zone.
- Forward reserve can serve its own cluster or its parent deep reserve.
- Forward reserve cannot freely serve unrelated clusters.

---

## 11. Network Map

Network Map visualizes nodes, tiers, health, and transfer flows.

### Header

Shows:

- number of nodes
- number of zones
- number of active transfer flows
- legend for node color

Node color represents worst health band across SKUs:

- Red: Critical
- Amber: Replenish
- Blue: Excess
- Green: Healthy

### Main map

Deep nodes appear in the top/deep tier of each zone. Forward nodes hang below the deep tier. Dashed hierarchy lines show parent-child relationships. Transfer arrows are drawn from source to destination and scaled by quantity.

Hover a node to see details.

### Node detail panel

Appears on hover.

Shows:

- Zone
- Tier
- Worst band
- Average availability

Links:

- `Action Center`: jump to action review.
- `Excess Radar`: shown when the node's worst band is excess.

### Zone Summary

Columns:

- Zone
- Zonal Fulfillment
- Critical node count
- Replenish node count
- Excess node count
- Nodes

Use this to identify region-level operating pressure.

---

## 12. Recommendations

Recommendations is the classic transfer recommendation review table.

### Top metric cards

| Card | Meaning |
|---|---|
| `SKUs Analyzed` | Distinct SKUs in recommendations. |
| `Shortfalls Found` | Number of recommendation rows. |
| `GMV Protected` | Sum of protected GMV where ASP is available. |
| `Net Benefit` | Sum of margin saved minus action/transfer costs where economics are available. |

### Priority Weights card

Lets you re-rank the visible table in what-if mode.

Sliders:

- `Shortfall urgency`: higher means prioritize lowest projected DOH.
- `Demand velocity`: higher means prioritize destinations with high forecast.
- `Lead time penalty`: higher means penalize slower lanes more.

Default weights:

`priority_score = shortfall_severity x 0.5 + demand_velocity x 0.3 - lead_time_penalty x 0.2`

`Reset` returns sliders to defaults.

Important:

- This re-ranks the table live.
- It does not persist changes.
- For legacy rows, score components may be approximated.

### Transfer Recommendations table controls

Search:

- Search by SKU or node name.

Status filter:

- All
- Pending
- Approved
- Rejected

Transfer type chips:

- All
- Intra-cluster
- Inter-cluster

Buttons:

- `Chat`: Opens chat about the loaded recommendation data.
- `Export`: Downloads current view as CSV.

Bulk approval bar:

- Appears when rows are selected.
- `Approve selected`: persists status as approved.
- `Reject selected`: persists status as rejected.
- `Clear`: clears selection.

### Table columns

| Column | Meaning |
|---|---|
| Select | Select for bulk status update. |
| Rank | Current rank after sorting/what-if scoring. |
| SKU | SKU code. |
| Source / Destination | Transfer route. |
| Qty | Transfer quantity. |
| GMV | GMV protected. |
| Net | Net benefit. |
| Dispatch | Planned dispatch date. |
| Arrival | Planned arrival date. |
| DOH Before | Destination projected cover before transfer. |
| DOH After | Destination projected cover after transfer. |
| Priority | Priority score. |
| Status | Pending, approved, rejected, etc. |

### Expanded recommendation row

Shows:

- insight badges
- business reasoning
- DOH before/after
- source DOH after transfer
- transfer cost
- margin saved
- lane cost
- replenishment alternatives
- approve/reject buttons
- why-not-source button when rejected source data exists

### Generate Reasoning

When a row has no reasoning, `Generate Reasoning` calls the selected model.

Use it to create a four-paragraph business explanation covering:

1. Source
2. Destination
3. Network context
4. Trade-off

Important:

- The model is instructed to use only numbers present in the input.
- Treat LLM reasoning as narrative. Validate against deterministic table fields and DecisionBrief.

### Why not other sources?

Opens an `Alternative source analysis` dialog.

It shows each rejected candidate source with:

- node
- rejection reason
- cluster
- stock
- surplus
- lead time
- generated plain-language explanation

Rejection reasons:

- `no_lead_time`: no lane was defined.
- `no_surplus`: source had no surplus above norm.
- `below_norm_after_transfer`: transfer would make source under-norm.
- `worse_lead_time`: source was viable but slower.
- `smaller_surplus`: same lead time but less surplus.

### Chat with Recommendations

Chat uses the loaded recommendation rows as context.

Suggested questions include:

- Which SKU has the highest total transfer volume?
- What are the most critical shortfalls?
- Show me all inter-cluster transfers.
- Which destination needs stock most urgently?

Limitation:

- Chat only knows the recommendation context sent to it, not all raw CSV rows or every persisted collection.

### Flag Insights

Calls the selected model to analyze recommendations for extra planning insights.

Use after deterministic review if you want another pass for anomalies. Deterministic algorithmic insights already exist before this button is used.

---

## 13. Scenarios

Scenarios creates simple cloned runs from the current recommendations.

### Inputs

- `Scenario Name`
- `Demand Uplift %`
- `Delayed PO Days`
- `Vendor Delay Days`
- `Target DOH Override`
- `Closed Lane Source`
- `Closed Lane Destination`

### Create Scenario Run

Creates:

- a scenario record
- a new scenario run
- cloned recommendations

Current behavior:

- Demand uplift scales transfer quantity and some value metrics.
- The page does not fully re-run the original planning engine from raw data.
- Some fields are stored as scenario metadata for future deeper scenario logic.

Use scenarios as directional what-if comparison, not as a full constrained re-optimization.

### Scenario History

Shows:

- scenario name
- uplift percentage
- scenario run ID
- created timestamp

---

## 14. Optimized Plan

Optimized Plan converts recommendations into executable plan lines.

### Mode badge

Shows:

- `HiGHS worker configured`: external optimizer worker is configured.
- `Local fallback mode`: no optimizer worker; the app uses ranked local fallback.

Current local fallback behavior:

- Excludes rejected recommendations.
- Sorts by net benefit when available, otherwise priority score.
- Creates plan lines in that order.

### Summary cards

| Card | Meaning |
|---|---|
| `Lines` | Plan line count. |
| `Units` | Total selected quantity. |
| `GMV` | Total GMV protected. |
| `Cost` | Total action cost. |
| `Net` | Total net benefit. |

### Buttons

`Build Optimized Plan`:

- Creates a planning job record.
- Creates an optimized plan summary.
- Creates optimized plan lines with `plan_line_uid`.
- Updates the run with optimizer status and plan-line count.

`Export with plan_line_uid`:

- Downloads plan lines as CSV.
- Use this export for execution teams.
- Preserve `plan_line_uid`; Control Tower uses it to match outcomes.

### Selected Plan Lines table

Columns:

- Plan Line UID
- SKU
- Route
- Qty
- Arrival
- Net
- Status

---

## 15. Control Tower

Control Tower is the post-decision monitoring screen.

### Upload Outcomes

Uploads `execution_outcomes.csv`.

The upload:

- Parses the CSV.
- Requires `plan_line_uid`.
- Enriches each row with `run_id` when it can match an optimized plan line.
- Marks rows as matched or unmatched.

### Metric cards

| Metric | Meaning |
|---|---|
| `Projected Stockouts Avoided` | Count of source plan lines/recommendations used for the view. |
| `GMV Protected` | Sum of GMV protected. |
| `Net Benefit` | Sum of net benefit. |
| `Units Moved` | Total transfer or selected quantity. |
| `Cost / Unit Protected` | Action cost divided by protected units. |
| `Aging High Insights` | Count of critical/high insights. |
| `Approval Conversion` | Approved recommendations divided by all recommendations. |
| `Released Not Received` | Released/in-transit/received-state lines minus received outcomes. |
| `Approved Not Released` | Approved recommendations not yet released. |
| `Source Stockout Caused` | Outcome rows where source stockout flag is true. |
| `Destination Stockout Observed` | Outcome rows where destination stockout flag is true. |
| `Excess After 7d` | Sum of excess quantity after 7 days from outcomes. |

### Top Constrained Nodes

Counts insights by node for:

- warehouse capacity blocked
- lane unavailable
- no feasible source

Use this to identify structural network problems.

### Recent Execution Outcomes

Shows recent uploaded outcomes:

- plan line
- received quantity
- match status
- notes

---

## 16. Visualizations

Visualizations are analysis aids over loaded recommendations.

### DOH Burn Projection

Shows projected days-on-hand over 15 days for one SKU.

Controls:

- SKU selector.

Chart lines:

- Dashed line: without transfer.
- Solid line: with recommended transfer.
- Reference line at 3 DOH: critical threshold.
- Reference line at 1 DOH: stockout risk.

Important:

- The with-transfer line assumes a simple estimated lead time of 2 days in the visualization.
- Use recommendation table fields for exact planned dates.

### SKU Health Heatmap

Shows SKU-node health by projected DOH relative to a default 7-day norm.

Color scale:

- less than 0.5x norm: deep red
- 0.5x to 1x norm: red
- 1x to 1.5x norm: amber
- 1.5x to 2x norm: light green
- greater than 2x norm: green

Important limitation:

- This heatmap derives from recommendation rows and estimates missing SKU-node cells.
- Use it for pattern spotting, not audit-grade exact NodeState reporting.

### Network Flow Map

Shows transfer flows between source and destination nodes.

Controls:

- `Geographic`: plots nodes using coordinates when at least two nodes have coordinates.
- `Schematic`: sources on top, destinations on bottom.

Metric pills:

- Transfers
- SKUs in Shortfall
- Nodes Affected
- Units at Risk

Flow line thickness indicates quantity. Node color indicates shortfall, warning, or surplus status based on DOH relative to the visualization's norm.

---

## 17. Pivot Builder

Pivot Builder creates configurable summaries of recommendation data.

### AI Pivot Generator

Enter a prompt such as:

`total transfer quantity by SKU and status`

Click `Generate Data View`.

The selected model returns a pivot configuration with:

- row dimensions
- optional column dimension
- metrics
- aggregations

Validate the generated fields before sharing results.

### Filters card

Filters:

- SKU
- Source Warehouse
- Destination Warehouse
- Date From
- Date To

Active filter count appears in the header. `Clear all` removes filters.

### Row Dimensions

Add or remove row grouping fields.

Available dimensions:

- SKU
- Source Node
- Source Name
- Dest Node
- Dest Name
- Status
- Dispatch Date
- Arrival Date

### Column Dimensions

Add or remove column grouping fields from the same dimension list.

### Metrics

Metric fields include:

- Transfer Qty
- Priority Score
- DOH Before
- DOH After
- Source DOH After
- Source Stock
- Dest Stock
- Source Forecast
- Dest Forecast
- GMV Protected
- Margin Saved
- Transfer Cost
- Net Benefit
- Count

Aggregations:

- sum
- avg
- count
- min
- max

### Pivot View

Shows row/column totals and a grand total.

Use cases:

- transfer quantity by SKU and status
- GMV protected by destination
- net benefit by source and destination
- count of pending transfers by arrival date

---

## 18. History

History lists prior runs.

Columns:

- Date
- Input Summary
- Recommendations
- Insights
- Status
- Actions

Badges:

- completion status
- run version

Actions:

- `View`: loads recommendations and insights for that run and opens Recommendations in read-only mode.
- `Compare`: preselects the run in Compare.

Important:

- Viewing a historical run loads its recommendations and insights. Command-center screens still primarily hydrate from the latest run on initial load.

---

## 19. Compare

Compare shows how recommendations changed between two runs.

### Run selectors

- `Run A`: baseline.
- `Run B`: comparison.

After both runs load, the screen computes a deterministic diff.

### Summary cards

| Card | Meaning |
|---|---|
| `New` | Recommendations in B but not A. |
| `Dropped` | Recommendations in A but not B. |
| `Changed` | Same SKU-source-destination but different qty or score. |
| `Net Qty Delta` | Net quantity change across added, removed, and changed rows. |

Clicking New/Dropped/Changed filters the table.

### Diff table

Columns:

- Status
- SKU
- Route
- Qty A
- Qty B
- Qty Delta
- Score A
- Score B

Match key:

`sku + source_node + dest_node`

If that key exists in both runs with the same quantity and score, it is unchanged.

---

## 20. Planning Logic And Calculations

This section documents the core math.

### Effective stock

Effective stock is the stock used by command-center positions.

`effective_stock = on_hand_stock + scheduled_PO_qty + in_transit_transfer_in_qty`

Only scheduled POs and in-transit transfer-ins inside the forecast horizon are folded in.

Open POs are not effective stock because no appointment is scheduled.

### Average daily demand

For each node-SKU:

`average_daily_demand = sum(forecast_qty) / number_of_forecast_dates`

If there is no demand, many stock-health calculations treat the row as not assessable or healthy.

### Projected DOH

For a stock position after waiting lead time:

`projected_doh = (stock - average_daily_demand x lead_time_days) / average_daily_demand`

If demand is zero or negative, DOH is treated as effectively infinite.

### Plain DOH

`doh = stock / average_daily_demand`

### Norm units

`norm_units = min_doh x average_daily_demand`

This is also the reorder point in the current system.

### Safety stock units

With safety stock input:

`safety_stock_units = safety_stock_days x average_daily_demand`

Fallback when missing:

`safety_stock_days = 0.5 x min_doh`

### Surplus quantity

`surplus_qty = stock - norm_units`

Positive means above norm. Negative means below norm.

### Shortfall quantity

`shortfall_qty = max(0, norm_units - stock)`

### Availability vs norm

`availability_pct = min(100, max(0, stock / norm_units x 100))`

If norm target is zero, availability is treated as 100%.

### Excess value

`excess_value = surplus_qty x ASP`

Only positive surplus counts. Missing ASP produces zero value.

### Risk value

`risk_value = shortfall_qty x ASP`

Only positive shortfall counts. Missing ASP produces zero value.

### Inventory bands

Bands are classified on effective stock:

| Band | Condition | Meaning |
|---|---|---|
| `below_ss` | `effective_stock < safety_stock_units` | Critical. Needs approval gate. |
| `below_norm` | `effective_stock < norm_units` | Replenish. Below reorder norm. |
| `excess` | `effective_stock > norm_units x 2` | Overstock. Review in Excess Radar. |
| `healthy` | otherwise | At or above norm and not excess. |

Classification priority:

1. Below safety stock
2. Below norm
3. Excess
4. Healthy

This priority protects against bad inputs such as safety stock greater than norm.

### Order-up-to level

Used for the Raise PO quantity:

`order_up_to_level = (norm_days + review_freq_days) x average_daily_demand`

The code caps it at the excess ceiling:

`order_up_to_level <= 2 x norm_units`

### Raise PO quantity

`raise_po_qty = max(0, order_up_to_level - effective_stock - open_po_qty)`

Open POs (status `open`) are deducted so the tool does not recommend buying what is already on order. Confirmed inbound (status `scheduled`/`in_transit`) is already inside `effective_stock`, so a PO is never counted twice.

### National sufficiency

For each SKU:

`national_effective_stock = sum(effective_stock across nodes)`

`national_norm_units = sum(norm_units across nodes)`

`national_sufficient = national_effective_stock >= 1.5 x national_norm_units`

Planner interpretation:

- If nationally sufficient, prefer moving stock rather than buying more, subject to economics.
- If nationally short, purchase or bridge actions become more likely.

### Transfer recommendation generation

For each node-SKU:

1. Compute average daily demand.
2. Compute projected inventory after waiting destination lead time.
3. Compute projected DOH.
4. If projected DOH is below `min_doh`, create a shortfall.
5. Evaluate every other node as a possible source.
6. Reject sources with:
   - no lead-time lane
   - no surplus
   - transfer would drop source below its own norm
7. Choose the viable source with:
   - shortest lead time first
   - largest surplus as tie breaker
8. Set transfer quantity:
   - at least 10 units
   - no more than shortfall
   - no more than source surplus
9. Compute priority score.
10. Keep top 50 recommendations.

### Priority score

Generation-time formula:

`priority_score = shortfall_severity x 0.5 + demand_velocity x 0.3 - lead_time_penalty x 0.2`

Where:

- `shortfall_severity = ((norm_doh - projected_doh) / norm_doh) x 100`
- `demand_velocity = destination_avg_daily_demand / max_avg_daily_demand x 100`
- `lead_time_penalty = chosen_lead_time / max_lead_time x 100`

Higher priority means more urgent or more beneficial according to the current heuristic.

### Dispatch and arrival dates

The recommender sets:

- dispatch date = tomorrow
- arrival date = dispatch date + selected lane lead time

### Transfer type

- `intra-cluster`: source and destination are in the same cluster.
- `inter-cluster`: source and destination are in different clusters.

### Exceptions and insights

Algorithmic exceptions include:

- `no_feasible_source`
- `high_risk_sku`
- `circular_risk`
- `source_at_risk_after_transfer`
- `excessive_transfer_cost`
- `inbound_po_arriving_soon`
- `lane_unavailable`
- `warehouse_capacity_blocked`
- `unmatched_plan_line_uid`
- `missing_economics`
- `bad_master_data`

Severity levels:

- critical
- high
- medium
- low

---

## 21. Action Recommendation Logic

The deterministic action planner assigns one action to each actionable NodeState row.

Inputs include:

- band
- effective stock
- safety stock
- norm
- average daily demand
- national sufficiency
- open PO quantity
- transfer viability
- review frequency
- transfer cost per unit
- margin per unit
- vendor lead days
- transfer lead time

### Action types

| Action | Meaning |
|---|---|
| `schedule_appointment` | An open PO exists and would cover norm. Schedule it. |
| `transfer` | Move stock from another node. |
| `raise_po` | Raise a PO toward the order-up-to level (unifies the former order_topup and po_review). |
| `bridge_transfer_plus_po` | Transfer enough to cover the vendor lead-time gap and also raise/schedule PO. |
| `redeploy` | Move excess to reachable need. |
| `liquidate` | No network demand exists for the excess. |
| `none` | No action needed or handled elsewhere. |

### Below safety stock

If band is `below_ss`:

- severity = critical
- requires approval = true
- auto-eligible = false
- still computes the concrete remediation action

Planner interpretation:

Do not just see "escalate"; inspect the actual recommended action and decide whether to approve.

### Below norm

If band is `below_norm`, the tool uses this waterfall:

1. If open PO exists and effective stock plus open PO covers norm -> `schedule_appointment`.
2. Else if national stock is sufficient and transfer is economical -> `transfer`.
3. Else if buying is needed but transfer is faster than vendor lead time -> `bridge_transfer_plus_po`.
4. Else -> `raise_po`.

### Healthy

If band is `healthy` but stock is below the order-up-to level:

- action = `raise_po`
- severity = low
- auto-eligible = true

Otherwise no action.

### Excess

Handled in Excess Radar, not Action Center.

### Economic gate

A transfer is economical only when:

`transfer_cost_per_unit < margin_per_unit`

If transfer cost per unit is greater than or equal to margin per unit, the tool prefers purchase/top-up logic.

### Bridge transfer plus PO

Used when purchase is needed but vendor lead time is slower than transfer lead time.

`lead_time_gap_days = vendor_lead_days - transfer_lead_time`

`bridge_qty = lead_time_gap_days x average_daily_demand`

Planner interpretation:

- Transfer covers the immediate exposure.
- PO fixes the underlying national shortage.

---

## 22. Fulfillment Logic

Fulfillment is calculated by deterministic simulation on effective stock.

Network model:

- `deep`: zone-level reserve.
- `forward`: cluster-level node with a parent deep reserve.
- `cluster`: city/local demand-stock unit.
- `zone`: group served by a deep reserve.

### Cluster fulfillment

Cluster fulfillment measures how much demand can be met by the same cluster's stock.

Waterfall step:

1. Same-cluster stock fills same-cluster demand.

Formula:

`cluster_fulfillment_pct = cluster_filled / total_demand x 100`

### Zonal fulfillment

Zonal fulfillment measures how much demand can be met inside the same zone.

Waterfall:

1. Same-cluster stock fills demand.
2. Residual demand can be filled by leftover parent deep reserve stock in the same zone.
3. Remaining unmet demand is not zonally fulfilled.

Formula:

`zonal_fulfillment_pct = zone_filled / total_demand x 100`

### Availability rollups

Zone-tier availability is norm-weighted:

`weighted_availability = sum(availability_pct x norm_units) / sum(norm_units)`

Network availability is calculated the same way across all zone-tier buckets.

### Derived hierarchy

If `cluster_definition` lacks `zone`, `tier`, or `parent_node_id`, the tool derives best-effort hierarchy:

- `tier` from `node_type` containing distribution-like wording.
- `zone` from cluster ID or `Unzoned`.
- parent from a deep node in the same zone when possible.

When derived, fulfillment is useful but should be treated as lower confidence.

---

## 23. DecisionBrief And Confidence

DecisionBrief is the structured "why this / why not" trace attached to V2 recommendations.

### Inputs snapshot

Includes only the values used for the decision:

- destination node
- SKU
- current stock
- average daily demand
- norm DOH
- projected DOH
- shortfall quantity
- chosen source
- chosen source surplus
- chosen source lead time when available

It is not a full raw input dump.

### Chosen action

Usually:

`Transfer X units from source`

### Alternatives

Can include:

- transfer
- expedite PO
- vendor replenishment
- do nothing

Each alternative may include:

- feasible quantity
- action cost
- net benefit
- arrival date

### Drivers

Examples:

- severe projected shortfall at destination
- chosen source retains comfortable post-transfer cover
- short lead time relative to cover window
- confidence capped by data flag

### Binding constraint

Current binding constraint is a heuristic proxy, not a mathematical solver dual.

Examples:

- source lead time
- lane capacity
- source surplus headroom
- receiving capacity

### Confidence formula

Inputs are normalized to 0-1:

- shortfall severity
- source surplus margin
- lead-time slack
- data completeness

Formula:

`clarity = 0.45 x shortfall_severity + 0.35 x source_surplus_margin + 0.20 x lead_time_slack`

`confidence = clarity x data_completeness`

If flagged, confidence is capped at 0.5.

Confidence label:

- High: at least 0.66
- Medium: 0.33 to 0.65
- Low: below 0.33

Flags that can cap confidence:

- data-quality flag
- unmapped SKU
- derived hierarchy
- missing economics

Planner interpretation:

- High confidence means the data and decision signals are clean enough to trust the recommendation more.
- Low confidence means review the input data and operating constraints before acting.

---

## 24. Recommendation Validation Checklist

Use this checklist before approving a recommendation or action.

### Data validation

1. Is the SKU mapped in `sku_master`?
2. Does the node have explicit zone/tier/parent hierarchy?
3. Does the SKU have ASP and margin in `sku_economics`?
4. Are lead-time lanes present and current?
5. Are lane closures or lane capacities uploaded if relevant?
6. Are scheduled POs and in-transit transfers current?
7. Are open POs complete and non-duplicated?
8. Does safety stock exist for important SKU-nodes?
9. Are there data-quality flags such as missing SOH or zero demand with stock?

### Service validation

1. Is destination DOH before transfer below norm or safety stock?
2. Does destination DOH after transfer reach a useful level?
3. Does source remain above norm after transfer?
4. Is source DOH after transfer acceptable for its service role?
5. Does the action improve cluster or zonal fulfillment?

### Economic validation

1. Is ASP available?
2. Is margin available?
3. Is transfer cost per unit below margin per unit?
4. Is net benefit positive?
5. Is a purchase/top-up better than transfer?
6. Is bridge transfer justified by vendor lead-time gap?

### Operational validation

1. Is the lane open?
2. Is the lane lead time realistic?
3. Is lane capacity sufficient?
4. Can source ship on dispatch date?
5. Can destination receive on arrival date?
6. Is there already inbound supply arriving soon?
7. Are there circular transfer risks?

### Action decision

Approve when:

- service risk is real
- source remains healthy
- economics are acceptable
- operational path is feasible
- confidence is adequate or reviewed manually

Drop when:

- data is wrong
- situation already resolved
- source would be harmed
- cost exceeds benefit
- action is not operationally feasible
- a PO or inbound shipment makes the transfer unnecessary

Stage when:

- the action is low-risk and suitable for later automation/export
- execution is not yet being triggered inside the tool

---

## 25. Analytics And Metrics Reference

### Service metrics

| Metric | Meaning |
|---|---|
| Cluster Fulfillment % | Share of demand filled by same-cluster stock. |
| Zonal Fulfillment % | Share of demand filled within same zone, including deep reserve. |
| Availability vs Norm | Stock as a percentage of norm target, capped at 100%. |

### Risk metrics

| Metric | Meaning |
|---|---|
| Critical count | SKU-node rows below safety stock. |
| Replenish count | SKU-node rows below norm but not below safety stock. |
| Risk value | Shortfall units x ASP. |
| Stockout risk | Very low projected DOH, especially below 1 day. |

### Excess metrics

| Metric | Meaning |
|---|---|
| Excess quantity | Stock above norm. |
| Excess value | Excess quantity x ASP. |
| Tied capital | Same as excess value in Excess Radar context. |

### Recommendation metrics

| Metric | Meaning |
|---|---|
| Transfer quantity | Units to move. |
| Priority score | Weighted urgency score. |
| DOH before | Destination projected cover before transfer. |
| DOH after | Destination projected cover after transfer. |
| Source DOH after | Source cover after transfer. |
| GMV protected | Protected units x ASP. |
| Margin saved | GMV protected x margin rate. |
| Transfer cost | Transfer quantity x lane cost per unit. |
| Net benefit | Margin saved - transfer/action cost. |

### Execution metrics

| Metric | Meaning |
|---|---|
| Approval conversion | Approved recommendations / all recommendations. |
| Released not received | Execution lag between release and receipt. |
| Approved not released | Planning-to-execution handoff gap. |
| Source stockout caused | Source-side service harm after action. |
| Destination stockout observed | Destination still stocked out after action. |
| Excess after 7d | Overstock remaining after execution. |

---

## 26. How To Validate Tool Recommendations Against Reality

The tool is only as good as its latest inputs. Before using recommendations as execution instructions, validate against operational systems.

### Compare against WMS/ERP

Check:

- on-hand quantity
- inventory status and quality holds
- blocked stock
- open reservations
- pending inbound
- pending outbound

### Compare against purchase systems

Check:

- open POs
- scheduled appointments
- vendor lead times
- vendor delays
- MOQ and pack constraints

### Compare against transport systems

Check:

- lane availability
- capacity
- cost
- cutoff time
- holiday/calendar restrictions

### Compare against warehouse capacity

Check:

- dispatch capacity at source
- receiving capacity at destination
- dock appointment availability
- labor constraints

### Compare against business context

Check:

- promotions
- product launches
- price changes
- catalog deactivation
- seller restrictions
- marketplace vs owned inventory
- high-value exceptions

### Use exceptions as a queue

Start with:

1. no feasible source
2. high risk SKU
3. source at risk after transfer
4. excessive transfer cost
5. warehouse capacity blocked
6. inbound PO arriving soon
7. lane unavailable
8. missing economics
9. bad master data

---

## 27. Known Limitations

### Single-snapshot limitation

The app mostly works from one uploaded snapshot plus forecast horizon. It does not yet reconstruct full historical demand, forecast error, lead-time variability, or inventory history.

Implications:

- Forecast-error attribution is limited.
- True statistical safety stock is not yet computed.
- Lost sales/censored demand can only be flagged, not fully reconstructed.

### Local fallback optimizer

Without an external optimizer worker, Optimized Plan uses a ranked deterministic fallback. It does not solve a full constrained optimization problem.

Implications:

- Capacity and category mix may be flagged but not globally optimized.
- Binding constraints in DecisionBrief are heuristic proxies.

### LLM limitations

The LLM can:

- explain recommendations
- chat about recommendations
- configure pivot views
- explain rejected sources
- flag extra insights

The LLM cannot be treated as the source of truth for numbers.

Always validate against deterministic fields.

### Visualizations limitation

Some visualization components derive from recommendation rows and estimate missing cells. Use them for exploration, not official audit metrics.

### Auto-execution disabled

The UI can stage actions, but execution is deferred. `Execute` is disabled in Action Center.

### Inbound & Capacity screen deferred

Pipeline inputs affect effective stock and insights, but the full inbound appointment/capacity planning screen is not yet implemented.

---

## 28. Troubleshooting

### Generate Recommendations is disabled

Check:

- all five required files are uploaded
- all required files show valid
- no advanced file is marked invalid
- file extension is `.csv`
- required columns match expected names

### No recommendations generated

Possible reasons:

- no destination projected DOH below norm
- no demand forecast for SKU-node rows
- norms are missing or zero
- lead times are missing
- inventory is already sufficient

### Many no-feasible-source exceptions

Check:

- lead-time lanes exist
- source nodes have surplus above norm
- lane overrides did not close key lanes
- cluster definitions include all nodes
- inventory snapshot is complete

### Fulfillment metrics look wrong

Check:

- `zone`, `tier`, and `parent_node_id` in `cluster_definition`
- deep nodes exist for each zone
- forecast demand is present for forward and deep nodes
- run is not marked hierarchy-derived

### Value metrics are zero

Check:

- `sku_economics.csv` uploaded
- `asp` populated
- `margin_pct` populated for margin and net benefit
- SKUs match exactly across files

### Action Center shows no rows

Possible reasons:

- no NodeState rows for the run
- run is legacy and needs re-run
- active filters remove all rows
- all positions are healthy and not due for review

### Network Map has no data

Possible reasons:

- no NodeState rows
- run predates command-center fields
- filters remove all nodes
- hierarchy fields missing

### Geographic map falls back to schematic

Geographic view needs at least two nodes with coordinates. Add `latitude` and `longitude` to `cluster_definition`, or use recognizable city names.

### Outcomes upload creates unmatched rows

Check:

- `plan_line_uid` exactly matches an exported optimized plan line
- you exported plan lines after building the optimized plan
- outcome file is for the same run

---

## 29. Planner Operating Playbooks

### Playbook A: Critical service rescue

1. Briefing -> check Critical count.
2. Action Center -> Critical Review.
3. Sort by Rev@Risk descending.
4. Expand top rows.
5. Validate source DOH after transfer.
6. Validate inbound PO and lane capacity.
7. Approve transfer, schedule PO, or bridge+PO.
8. Export queue.
9. After execution, upload outcomes in Control Tower.

### Playbook B: Working-capital cleanup

1. Briefing -> check Excess Value.
2. Excess Radar -> threshold norm x2.
3. Sort by Rs. Tied.
4. Review Redeploy rows first.
5. Validate reachable shortfalls.
6. Hold rows with unreachable demand.
7. Liquidate rows with no network demand.
8. Use Pivot Builder for excess by BU/category if needed.

### Playbook C: Transfer approval meeting

1. Recommendations -> filter pending.
2. Review top priority rows.
3. Expand each high-value row.
4. Check alternatives and rejected sources.
5. Use why-not-source explanations for disputed routes.
6. Approve/reject.
7. Build Optimized Plan.
8. Export plan lines.

### Playbook D: Weekly planning review

1. History -> identify the week's runs.
2. Compare latest run vs prior run.
3. Review New, Dropped, Changed.
4. Pivot by SKU/category/status.
5. Control Tower -> review execution gaps.
6. Briefing -> review loss attribution drivers.
7. Create master-data cleanup actions for recurring issues.

---

## 30. Glossary

`ASP`: Average selling price.

`Cluster`: Local demand/stocking unit.

`Deep reserve`: Zone-level reserve that can support forward nodes in its zone.

`DOH`: Days on hand.

`Effective stock`: On-hand stock plus scheduled POs plus in-transit transfer-ins.

`Forward reserve`: Cluster-level node that serves its own cluster and maps to a parent deep reserve.

`GMV protected`: Protected units multiplied by ASP.

`Min DOH`: Holding norm in days. Current reorder point.

`National sufficient`: SKU has at least 1.5x aggregate norm units across the network.

`Net benefit`: Margin saved minus action cost.

`NodeState`: Persisted per-run SKU-node stock-health row.

`Open PO`: Purchase order raised but not scheduled. Does not count as effective stock.

`Scheduled PO`: Purchase order with appointment date. Counts as effective stock inside horizon.

`Safety stock`: Critical floor in days or units.

`Shortfall`: Units required to reach norm.

`Surplus`: Units above norm.

`Zone`: Region served by a deep reserve.

---

## 31. Quick Reference: What To Trust First

Use this order when decisions matter:

1. Uploaded source data and operational systems.
2. Deterministic NodeState, Recommendation, and Run metrics.
3. DecisionBrief and confidence factors.
4. Algorithmic insights and exceptions.
5. LLM reasoning, chat, and generated explanations.
6. Exploratory visualizations.

The tool is designed to make decisions faster, but the planner owns the final operational approval.
