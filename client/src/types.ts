export type UserRole = 'salesman' | 'admin' | 'production' | 'auditor' | 'owner';

export interface AuthUser {
  id: number;
  username: string;
  fullName: string;
  role: UserRole;
}

export interface DemoUser {
  id: number;
  username: string;
  full_name: string;
  role: UserRole;
  phone: string;
}

export interface Item {
  id: number;
  sku: string;
  name: string;
  name_ta: string | null;
  item_type: 'raw_material' | 'packaging' | 'finished_good';
  unit_family: 'mass' | 'volume' | 'count';
  default_unit: 'kg' | 'g' | 'L' | 'ml' | 'piece' | 'packet' | 'carton';
  pack_size_g: number | null;
  packets_per_carton: number | null;
  hsn_code: string;
  gst_rate_bps: number;
  selling_price_paisa: number;
  reorder_level_milli: number;
  shelf_life_days: number;
  balance_milli: number;
  balance_value_paisa: number;
}

export interface Customer {
  id: number;
  name: string;
  customer_type: 'retailer' | 'distributor';
  gstin: string | null;
  state_code: string;
  state_name: string;
  address: string;
  phone: string | null;
  assigned_salesman_id: number | null;
}

export interface Supplier {
  id: number;
  name: string;
  gstin: string | null;
  state_code: string;
  state_name: string;
  phone: string | null;
}

export interface BomLine {
  id: number;
  item_id: number;
  sku: string;
  item_name: string;
  item_name_ta: string | null;
  qty_milli: number;
  input_unit: string;
  line_type: 'raw_material' | 'packaging';
  unit_family: 'mass' | 'volume' | 'count';
  default_unit: string;
  current_stock_milli: number;
}

export interface Bom {
  id: number;
  product_id: number;
  product_sku: string;
  product_name: string;
  product_name_ta: string | null;
  name: string;
  expected_yield_milli: number;
  yield_unit: string;
  base_dough_kg: number | null;
  lines: BomLine[];
}

export interface OrderLine {
  id: number;
  product_id: number;
  product_name: string;
  product_name_ta: string | null;
  product_sku: string;
  qty_milli: number;
  input_unit: string;
  unit_price_paisa: number;
  gst_rate_bps: number;
  line_taxable_paisa: number;
}

export interface SalesOrder {
  id: number;
  order_no: string;
  client_offline_id: string | null;
  customer_id: number;
  customer_name: string;
  customer_type: string;
  customer_state_code: string;
  customer_state_name: string;
  salesman_id: number;
  salesman_name: string;
  order_date: string;
  status: 'SUBMITTED' | 'APPROVED' | 'INVOICED' | 'DISPATCHED' | 'REJECTED' | 'CANCELLED';
  rejection_reason: string | null;
  notes: string | null;
  invoice_id: number | null;
  invoice_no: string | null;
  invoice_status: string | null;
  invoice_total_paisa: number | null;
  lines: OrderLine[];
}

export interface ProductionRun {
  id: number;
  run_no: string;
  bom_id: number;
  product_id: number;
  product_name: string;
  product_sku: string;
  selling_price_paisa: number;
  bom_name: string;
  batch_multiplier: number;
  status: 'IN_PROGRESS' | 'COMPLETED';
  planned_yield_milli: number;
  actual_good_yield_milli: number;
  damaged_pouches_milli: number;
  cartons_used_milli: number;
  yield_variance_pct: number;
  yield_flagged: number;
  material_cost_paisa: number;
  packaging_cost_paisa: number;
  overhead_cost_paisa: number;
  total_cost_paisa: number;
  cost_per_packet_paisa: number;
  run_date: string;
  notes: string | null;
  consumptions: Array<{
    id: number;
    item_id: number;
    item_name: string;
    item_name_ta: string | null;
    item_sku: string;
    line_type: 'raw_material' | 'packaging';
    planned_qty_milli: number;
    actual_qty_milli: number;
    scrap_qty_milli: number;
    input_unit: string;
    variance_pct: number;
    flagged: number;
    cost_paisa: number;
  }>;
  overheads: Array<{
    id: number;
    category: 'LABOUR' | 'GAS_POWER' | 'OTHER';
    description: string;
    amount_paisa: number;
  }>;
}
