// Deterministic generator for the enriched demo dataset (PRD remediation).
// Authors a diverse SKU population that exercises every Action Center branch:
//   transfer · order_topup (purchase) · schedule_appointment · escalate · po_review
//   · excess/redeploy · liquidate · pipeline-covered (effective stock) · uneconomical-transfer→buy
// Run: node scripts/gen_enriched_samples.mjs   → writes public/samples/*.csv
import { writeFileSync, mkdirSync } from 'fs'
import { dirname, join } from 'path'
import { fileURLToPath } from 'url'

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'samples')
mkdirSync(OUT, { recursive: true })
const DATES = ['2026-06-15', '2026-06-16', '2026-06-17', '2026-06-18', '2026-06-19']
const csv = (rows) => rows.map(r => r.join(',')).join('\n') + '\n'
const write = (name, header, rows) => { writeFileSync(join(OUT, name), csv([header, ...rows])); console.log(`${name}: ${rows.length} rows`) }

// node_id, node_name, node_type, cluster_id, lat, lng, zone, tier, parent
const NODES = [
  ['N001','Mumbai Deep Reserve','distribution_center','CL-MUM','19.0760','72.8777','West','deep',''],
  ['N002','Delhi Deep Reserve','distribution_center','CL-DEL','28.6139','77.2090','North','deep',''],
  ['N003','Bangalore Deep Reserve','distribution_center','CL-BLR','12.9716','77.5946','South','deep',''],
  ['N004','Kolkata Deep Reserve','distribution_center','CL-KOL','22.5726','88.3639','East','deep',''],
  ['N005','Pune Forward','store','CL-PUN','18.5204','73.8567','West','forward','N001'],
  ['N006','Nagpur Forward','store','CL-NAG','21.1458','79.0882','West','forward','N001'],
  ['N007','Lucknow Forward','warehouse','CL-LKO','26.8467','80.9462','North','forward','N002'],
  ['N008','Jaipur Forward','store','CL-JAI','26.9124','75.7873','North','forward','N002'],
  ['N009','Coimbatore Forward','store','CL-COI','11.0168','76.9558','South','forward','N003'],
  ['N010','Patna Forward','warehouse','CL-PAT','25.5941','85.1376','East','forward','N004'],
]

// sku, bu, vertical, category, seller_type, seller_id, brand, description, asp, margin_pct, pack, moq, vendor, vlt, vcost
const SKUS = [
  ['SKU-A100','Electronics','Mobiles','smartphones','FBF','SLR-001','Acme','5G Smartphone 128GB','200','18','10','100','VEND-01','7','150'],
  ['SKU-B200','Home','Kitchen','cookware','Marketplace','SLR-114','HomeCo','Non-stick Pan 24cm','120','8','5','200','VEND-02','5','100'],
  ['SKU-C300','Electronics','Audio','headphones','FBF','SLR-001','Acme','Wireless Earbuds','90','12','1','50','VEND-01','6','70'],
  ['SKU-D400','Fashion','Footwear','sneakers','Marketplace','SLR-220','StepUp','Running Shoes','60','5','1','100','VEND-03','10','50'],
  ['SKU-E500','Home','Furnishing','bedsheets','Direct','SLR-330','SleepWell','Cotton Bedsheet King','150','20','1','50','VEND-03','8','110'],
  ['SKU-F600','Grocery','Staples','atta','Direct','SLR-440','DailyGrain','Whole Wheat Atta 10kg','40','10','20','500','VEND-04','4','32'],
  ['SKU-H800','Beauty','Skincare','cream','Marketplace','SLR-550','GlowCo','Day Cream 50g','80','15','1','100','VEND-04','6','60'],
]

// node, sku, on_hand, norm_doh, ss_days, daily  → drives inventory/norms/safety_stock/forecast
const POS = [
  // A100 — national SUFFICIENT + imbalanced → TRANSFER (economical, margin 36 >> ₹8) + EXCESS/REDEPLOY
  ['N001','SKU-A100',4000,14,4,100], // excess (>2x1400)
  ['N002','SKU-A100',1500,10,4,60],  // excess (>2x600)
  ['N005','SKU-A100',400,10,4,80],   // below_norm → transfer from N001 (West zone). vendor LT 7 > transfer LT 2 → bridge case
  // B200 — national SHORT → PURCHASE everywhere; one below_ss → ESCALATE
  ['N006','SKU-B200',200,10,4,60],   // below_ss (200<240) → escalate
  ['N007','SKU-B200',350,10,4,50],   // below_norm → order_topup
  ['N002','SKU-B200',300,12,4,70],   // below_norm → order_topup
  // C300 — ESCALATE + SCHEDULE_APPOINTMENT (open PO covers)
  ['N004','SKU-C300',150,12,4,80],   // below_ss → escalate
  ['N010','SKU-C300',250,10,4,40],   // below_norm, open PO 200 → 450>=400 → schedule_appointment
  // D400 — national sufficient + imbalanced BUT margin 3 < ₹8 transfer → UNECONOMICAL → PURCHASE
  ['N003','SKU-D400',1800,14,5,50],  // excess
  ['N009','SKU-D400',250,10,5,40],   // below_norm → (economic gating) order_topup instead of transfer
  // E500 — HEALTHY but below order-up-to → PO REVIEW
  ['N008','SKU-E500',850,10,3,80],
  // F600 — on-hand low but scheduled PO + in-transit lift EFFECTIVE stock → healthy/no action
  ['N002','SKU-F600',200,10,4,100],
  // H800 — big overstock, no network demand elsewhere → EXCESS → LIQUIDATE
  ['N001','SKU-H800',1000,5,2,20],
  // Pipeline-interaction cases (scheduled / in-transit):
  ['N006','SKU-A100',300,10,4,70],  // +scheduled PO 500 → eff 800 ≥ norm 700 → healthy (PO lifts it)
  ['N009','SKU-C300',200,10,4,50],  // +in-transit 350 → eff 550 ≥ norm 500 → healthy (transfer en route)
  ['N005','SKU-B200',250,10,4,40],  // +scheduled PO 100 (insufficient) → still below_norm → order_topup
  ['N008','SKU-A100',600,10,3,50],  // healthy filler (adds national A100 cover)
]

// lanes: source, dest, lt (transfer LTs short; cross-zone longer)
const LANES = [
  ['N001','N005','2'],['N001','N006','2'],['N002','N007','2'],['N002','N008','2'],
  ['N003','N009','2'],['N004','N010','2'],
  ['N001','N002','3'],['N002','N001','3'],['N003','N001','4'],['N001','N003','4'],
  ['N002','N005','3'],['N003','N005','4'],
]

// scheduled POs (carry appointment_date → counted as scheduled inbound / effective stock)
const SCHED = [
  ['PO-7001','N002','SKU-F600','600','2026-06-17','VEND-04','scheduled','','',''],
  ['PO-7002','N006','SKU-A100','500','2026-06-18','VEND-01','scheduled','true','2','12'], // lifts N006 A100 to healthy; expedite-eligible
  ['PO-7003','N005','SKU-B200','100','2026-06-19','VEND-02','scheduled','','',''],          // insufficient — N005 B200 still below norm
  ['PO-7004','N008','SKU-E500','200','2026-06-18','VEND-03','confirmed','','',''],
  ['PO-7005','N003','SKU-D400','250','2026-06-17','VEND-03','scheduled','','',''],
]
// in-transit transfers (initiated → counted in effective stock)
const TRANSIT = [
  ['TR-8001','N001','N002','SKU-F600','400','2026-06-16','in_transit',''],
  ['TR-8002','N003','N009','SKU-C300','350','2026-06-16','in_transit',''], // lifts N009 C300 to healthy
  ['TR-8003','N001','N005','SKU-A100','150','2026-06-17','in_transit',''], // partial — N005 A100 still below norm
]
// open POs (non-cancelled, NOT scheduled → not in effective stock)
const OPEN = [
  ['OPO-5001','N010','SKU-C300','200','2026-06-10','VEND-01','in_progress'], // covers C300 N010 → schedule
  ['OPO-5002','N007','SKU-B200','120','2026-06-11','VEND-02','created'],      // insufficient → order_topup still
]

write('cluster_definition.csv', ['node_id','node_name','node_type','cluster_id','latitude','longitude','zone','tier','parent_node_id'], NODES)
write('sku_master.csv', ['sku','bu','vertical','category','seller_type','seller_id','brand','description'], SKUS.map(s => s.slice(0,8)))
write('sku_economics.csv', ['sku','category','asp','margin_pct','pack_size','moq','vendor_id','vendor_lead_days','vendor_cost_per_unit'],
  SKUS.map(s => [s[0], s[3], s[8], s[9], s[10], s[11], s[12], s[13], s[14]]))
write('inventory_snapshot.csv', ['node_id','sku','current_stock'], POS.map(p => [p[0], p[1], p[2]]))
write('holding_norms.csv', ['node_id','sku','min_doh'], POS.map(p => [p[0], p[1], p[3]]))
write('safety_stock.csv', ['node_id','sku','safety_stock_days'], POS.map(p => [p[0], p[1], p[4]]))
write('demand_forecast.csv', ['node_id','sku','date','forecast_qty'], POS.flatMap(p => DATES.map(d => [p[0], p[1], d, p[5]])))
write('lead_times.csv', ['source_node_id','dest_node_id','lead_time_days'], LANES)
write('scheduled_pos.csv', ['po_id','node_id','sku','qty','appointment_date','vendor_id','status','expedite_eligible','expedite_lead_days','expedite_cost_per_unit'], SCHED)
write('in_transit_transfers.csv', ['transfer_id','source_node_id','dest_node_id','sku','qty','expected_arrival_date','status','linked_plan_line_uid'], TRANSIT)
write('open_pos.csv', ['po_id','node_id','sku','qty','raised_date','vendor_id','status'], OPEN)
console.log('done')
