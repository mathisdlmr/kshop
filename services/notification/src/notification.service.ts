import { env } from '@kshop/nest-kit';
import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { createTransport } from 'nodemailer';
import { PrismaClient } from './generated/prisma/client.js';
import { render } from './templates.js';

const CONNECT_TIMEOUT_MS = 5_000;
// Longer: a slow server may already have accepted the email, and each new try would send a copy.
const ANSWER_TIMEOUT_MS = 20_000;

@Injectable()
export class NotificationService implements OnApplicationShutdown {
  private readonly logger = new Logger('notification');
  private readonly from = env('EMAIL_FROM');
  // The address chooses where the emails go: Mailpit, or a real provider.
  private readonly smtp = createTransport({
    url: env('SMTP_URL'),
    connectionTimeout: CONNECT_TIMEOUT_MS,
    greetingTimeout: CONNECT_TIMEOUT_MS,
    socketTimeout: ANSWER_TIMEOUT_MS,
  });

  constructor(private readonly prisma: PrismaClient) {}

  // Sends first, then remembers it. A stop between the two sends the email twice: that is better
  // than never. The address never goes in the logs.
  async send(messageId: string, to: string, template: string, params: unknown) {
    const fields = { message_id: messageId, template };
    const email = render(template, params);
    if (await this.prisma.processedMessage.findUnique({ where: { id: messageId } })) {
      this.logger.log('email already sent', fields);
      return;
    }
    await this.smtp.sendMail({ from: this.from, to, ...email }).catch((error) => {
      // The text of the error can contain the address: keep only the codes.
      throw new Error(`email not sent: ${error.code}, SMTP ${error.responseCode}`);
    });
    this.logger.log('email sent', fields);
    await this.prisma.processedMessage.create({ data: { id: messageId } });
  }

  async checkDatabase() {
    await this.prisma.$queryRaw`SELECT 1`;
  }

  // Runs after the last message.
  onApplicationShutdown() {
    return this.prisma.$disconnect();
  }
}
