import { UnreadableError } from '@kshop/nest-kit';

interface Email {
  subject: string;
  text: string;
}

interface OrderConfirmed {
  order_id: string;
  total_cents: number;
  lines: { name: string; quantity: number; unit_price_cents: number }[];
}

// One function per template of docs/specs/02-messages.md. Plain text: every mail reader shows it.
const TEMPLATES: Record<string, (params: never) => Email> = {
  // The number is the one that the shop shows: the last 8 characters.
  order_confirmed: ({ order_id, total_cents, lines }: OrderConfirmed) => ({
    subject: `Commande ${order_id.slice(-8)} confirmée`,
    text: [
      'Bonjour,',
      '',
      'Votre paiement est accepté. Vous avez commandé :',
      '',
      ...lines.map((line) => {
        return `- ${line.name} × ${line.quantity} : ${euros(line.unit_price_cents * line.quantity)}`;
      }),
      '',
      `Total : ${euros(total_cents)}`,
      '',
      'Boutique de démonstration : rien n’est vraiment vendu.',
    ].join('\n'),
  }),
};

// A mistake in the message fails every time: no need to try again.
export function render(template: string, params: unknown): Email {
  if (!Object.hasOwn(TEMPLATES, template)) throw new UnreadableError(`no template ${template}`);
  try {
    return TEMPLATES[template](params as never);
  } catch (error) {
    throw new UnreadableError(`wrong params for ${template}: ${error}`);
  }
}

function euros(cents: number) {
  if (!Number.isInteger(cents)) throw new Error('a price is not a whole number of cents');
  return (cents / 100).toLocaleString('fr', { style: 'currency', currency: 'EUR' });
}
