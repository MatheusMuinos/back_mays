import { HttpError } from './response.mjs';

export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function field(data, key, label, max, required = true) {
  const value = typeof data?.[key] === 'string' ? data[key].trim() : '';
  if (value.length > max || (required && !value)) {
    throw new HttpError(400, `Confira o campo ${label}.`);
  }
  return value;
}

export function identity(data, phoneRequired) {
  const name = field(data, 'name', 'nome', 120);
  const email = field(data, 'email', 'e-mail', 254);
  const phone = field(data, 'phone', 'telefone', 24, phoneRequired);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Confira o e-mail.');
  if (phone && (!/^\+?[\d ().-]+$/.test(phone) || !/^\d{10,13}$/.test(phone.replace(/\D/g, '')))) {
    throw new HttpError(400, 'Informe um telefone com DDD.');
  }
  return { name, email, phone };
}
