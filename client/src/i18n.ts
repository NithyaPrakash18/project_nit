export type Lang = 'en' | 'ta';

const DICT: Record<string, { en: string; ta: string }> = {
  appTitle: { en: 'Cauvery Crunch Snacks', ta: 'காவேரி கிரஞ்ச் ஸ்நாக்ஸ்' },
  subtitle: { en: 'Order-to-Audit Manufacturing System', ta: 'ஆர்டர்-முதல்-தணிக்கை அமைப்பு' },
  logout: { en: 'Switch Role / Logout', ta: 'வெளியேறு' },
  newOrder: { en: 'New Order', ta: 'புதிய ஆர்டர்' },
  myOrders: { en: 'My Orders', ta: 'என் ஆர்டர்கள்' },
  mySales: { en: 'Customer Sales', ta: 'வாடிக்கையாளர் விற்பனை' },
  visitLog: { en: 'GPS Visits', ta: 'பயண பதிவு' },
  selectCustomer: { en: 'Select Customer', ta: 'வாடிக்கையாளரைத் தேர்ந்தெடுக்கவும்' },
  submitOrder: { en: 'Submit Order to Factory', ta: 'தொழிற்சாலைக்கு ஆர்டர் அனுப்பு' },
  saveOffline: { en: 'Save Order Offline', ta: 'ஆஃப்லைனில் சேமி' },
  productionRuns: { en: 'Production Runs', ta: 'உற்பத்தி ஓட்டங்கள்' },
  recordPurchase: { en: 'Record Purchase', ta: 'கொள்முதல் பதிவு' },
  bomRecipes: { en: 'BOM Recipes', ta: 'செய்முறை (BOM)' },
  stockBatches: { en: 'Stock & Batches', ta: 'இருப்பு & பேட்ச்கள்' },
  startRun: { en: 'Start Production Run & Issue Raw Materials', ta: 'உற்பத்தியைத் தொடங்கி மூலப்பொருள் வழங்குக' },
  completeRun: { en: 'Record Output & Complete Run', ta: 'உற்பத்தி வெளியீட்டை பதிவு செய்க' },
  addOverheads: { en: 'Add Labour & Power Overheads', ta: 'கூலி & மின்சார செலவு சேர்' },
  planned: { en: 'Planned', ta: 'திட்டமிட்டது' },
  actual: { en: 'Actual', ta: 'நடைமுறை' },
  variance: { en: 'Variance', ta: 'வேறுபாடு' },
  flaggedAlert: { en: 'FLAGGED (>3%)', ta: 'எச்சரிக்கை (>3%)' },
  goodPackets: { en: 'Good Packets Produced', ta: 'நல்ல பாக்கெட்டுகள்' },
  damagedPouches: { en: 'Damaged Pouches', ta: 'சேதமடைந்த பவுச்கள்' },
  cartonsUsed: { en: 'Cartons Used', ta: 'பயன்படுத்திய அட்டைப்பெட்டிகள்' },
};

export function t(key: string, lang: Lang): string {
  return DICT[key]?.[lang] ?? DICT[key]?.en ?? key;
}
