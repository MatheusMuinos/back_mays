import nodemailer from 'nodemailer';
import { mail, publicUrl, storeInfo } from '../config.mjs';

let transport;
const oneLine = (value) => String(value).replace(/[\r\n]+/g, ' ').trim();
const money = (cents) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);

function getTransport() {
  if (!mail.url) return undefined;
  // MAYS_SMTP_URL=json só registra o e-mail no console (útil em testes e na primeira configuração).
  transport ??= nodemailer.createTransport(mail.url === 'json' ? { jsonTransport: true } : mail.url);
  return transport;
}

async function deliver(message) {
  const mailer = getTransport();
  if (!mailer) return;
  try {
    const info = await mailer.sendMail({ from: mail.from || storeInfo.email || 'loja@localhost', ...message });
    if (mail.url === 'json') console.log('E-mail simulado:', info.message);
  } catch (error) {
    console.error('Falha ao enviar e-mail:', error.code || error.name);
  }
}

function orderText(order) {
  const lines = order.items.map((item) => `- ${item.quantity} x ${item.name} (${money(item.unitPriceCents)})`);
  const shipping = order.shippingCents == null ? 'a combinar' : money(order.shippingCents);
  const total = order.shippingCents == null ? '' : `\nTotal: ${money(order.subtotalCents + order.shippingCents)}`;
  return `${lines.join('\n')}\n\nSubtotal: ${money(order.subtotalCents)}\nEntrega: ${shipping}${total}`;
}

/** Avisa a loja e confirma ao cliente. Nunca interrompe o pedido se o envio falhar. */
export function notifyOrder(order) {
  const { customer } = order;
  if (mail.to) {
    void deliver({
      to: mail.to,
      replyTo: customer.email,
      subject: oneLine(`Novo pedido de ${customer.name}`),
      text: `Pedido ${order.id}\n\n${orderText(order)}\n\nCliente: ${customer.name}\nE-mail: ${customer.email}\nTelefone: ${customer.phone}\nEndereço: ${customer.address}, ${customer.city}/${customer.state}, CEP ${customer.zipCode}\nMensagem do cartão: ${order.giftMessage || '(nenhuma)'}\n\nPainel: ${publicUrl}/admin`,
    });
  }
  void deliver({
    to: customer.email,
    subject: oneLine(`Recebemos seu pedido - ${storeInfo.name}`),
    text: `Olá, ${customer.name}!\n\nRecebemos sua solicitação.\n\n${orderText(order)}\n\nCódigo do pedido: ${order.id}\nAcompanhe em: ${publicUrl}/track-order\n\nA loja vai confirmar a disponibilidade e combinar o pagamento pelo contato informado.${storeInfo.paymentNote ? `\n\n${storeInfo.paymentNote}` : ''}\n\n${storeInfo.name}`,
  });
}

export function notifyMessage(message) {
  if (!mail.to) return;
  void deliver({
    to: mail.to,
    replyTo: message.email,
    subject: oneLine(`Contato pelo site: ${message.subject}`),
    text: `De: ${message.name} <${message.email}>\nTelefone: ${message.phone || '(não informado)'}\n\n${message.message}`,
  });
}
