const env = process.env;
const list = (value, fallback) => (value || fallback).split(',').map((item) => item.trim()).filter(Boolean);

export const allowedOrigins = list(env.MAYS_ORIGINS, 'http://localhost:5173,http://127.0.0.1:5173');
export const productCategories = ['Buquês', 'Arranjos', 'Plantas', 'Cestas', 'Ocasiões Especiais'];
export const publicUrl = (env.MAYS_PUBLIC_URL || allowedOrigins[0]).replace(/\/+$/, '');

/** Dados da loja mostrados no site (rodapé, páginas legais, contato e pagamento). */
export const storeInfo = {
  name: env.MAYS_STORE_NAME || "May's Flowers",
  legalName: env.MAYS_LEGAL_NAME || '',
  cnpj: env.MAYS_CNPJ || '',
  phone: env.MAYS_PHONE || '',
  whatsapp: (env.MAYS_WHATSAPP || '').replace(/\D/g, ''),
  email: env.MAYS_STORE_EMAIL || '',
  address: env.MAYS_ADDRESS || '',
  hours: env.MAYS_HOURS || '',
  instagram: env.MAYS_INSTAGRAM || '',
  pixKey: env.MAYS_PIX_KEY || '',
  paymentNote: env.MAYS_PAYMENT_NOTE || '',
};

export const mail = {
  url: env.MAYS_SMTP_URL || '',
  from: env.MAYS_MAIL_FROM || '',
  to: env.MAYS_MAIL_TO || storeInfo.email,
};
