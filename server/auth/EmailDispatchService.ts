/**
 * ETAPA 6 — SERVICIO DE CORREO PARA VERIFICACIÓN Y RECUPERACIÓN DE CONTRASEÑA
 *
 * - Compatible con cualquier servidor SMTP gratuito (Gmail App Password, Brevo, Mailtrap, etc.)
 *   configurado exclusivamente mediante variables de entorno del servidor (`SMTP_*`).
 * - Si no hay SMTP configurado, opera honestamente en modo `DEV_PREVIEW` sin simular
 *   un envío externo inexistente y sin requerir ningún servicio de pago.
 */

import nodemailer, { type Transporter } from 'nodemailer';
import type { EmailDeliveryMode } from '../../shared/config/AccountSchemaConfig';

export interface EmailSendResult {
  readonly delivered: boolean;
  readonly mode: EmailDeliveryMode;
  readonly previewCode?: string;
}

export class EmailDispatchService {
  public readonly mode: EmailDeliveryMode;
  private readonly transporter: Transporter | null;
  private readonly fromAddress: string;
  private readonly publicAppUrl: string;
  private readonly exposePreviewCode: boolean;

  constructor(options?: { readonly exposePreviewCode?: boolean }) {
    const host = process.env.SMTP_HOST?.trim() ?? '';
    const user = process.env.SMTP_USER?.trim() ?? '';
    const pass = process.env.SMTP_PASS?.trim() ?? '';
    const port = Number.parseInt(process.env.SMTP_PORT ?? '587', 10);
    const secure = process.env.SMTP_SECURE === 'true';

    this.fromAddress =
      process.env.SMTP_FROM?.trim() || user || 'no-reply@geometric-arena.local';
    this.publicAppUrl = (process.env.APP_PUBLIC_URL?.trim() || '').replace(
      /\/+$/,
      ''
    );
    // Solo expone código de vista previa cuando no existe SMTP real y estamos en entorno de desarrollo/pruebas
    this.exposePreviewCode =
      options?.exposePreviewCode ?? process.env.NODE_ENV !== 'production';

    if (host && user && pass) {
      this.mode = 'SMTP_ACTIVE';
      this.transporter = nodemailer.createTransport({
        host,
        port: Number.isFinite(port) ? port : 587,
        secure,
        auth: { user, pass },
      });
    } else {
      this.mode = 'DEV_PREVIEW';
      this.transporter = null;
    }
  }

  public async sendEmailVerification(
    toEmail: string,
    username: string,
    code: string
  ): Promise<EmailSendResult> {
    const linkHint = this.publicAppUrl
      ? `\nTambién puedes abrir el juego en ${this.publicAppUrl} e introducir el código.`
      : '';

    if (this.transporter) {
      try {
        await this.transporter.sendMail({
          from: this.fromAddress,
          to: toEmail,
          subject: 'Geometric Arena — Verifica tu correo electrónico',
          text: `Hola ${username},\n\nTu código de verificación de cuenta en Geometric Arena es:\n\n${code}\n\nEste código caduca en 24 horas.${linkHint}\n\nSi no creaste esta cuenta, puedes ignorar este mensaje.`,
        });
        return { delivered: true, mode: 'SMTP_ACTIVE' };
      } catch (err) {
        console.error(
          '[Stage6 Email] Fallo al enviar correo de verificación SMTP:',
          err instanceof Error ? err.message : String(err)
        );
        return { delivered: false, mode: 'SMTP_ACTIVE' };
      }
    }

    return {
      delivered: false,
      mode: 'DEV_PREVIEW',
      previewCode: this.exposePreviewCode ? code : undefined,
    };
  }

  public async sendPasswordReset(
    toEmail: string,
    username: string,
    code: string
  ): Promise<EmailSendResult> {
    if (this.transporter) {
      try {
        await this.transporter.sendMail({
          from: this.fromAddress,
          to: toEmail,
          subject: 'Geometric Arena — Recuperación de contraseña',
          text: `Hola ${username},\n\nRecibimos una solicitud para restablecer la contraseña de tu cuenta.\n\nCódigo de recuperación (válido 30 minutos):\n\n${code}\n\nSi no solicitaste este cambio, ignora este correo y tu contraseña seguirá igual.`,
        });
        return { delivered: true, mode: 'SMTP_ACTIVE' };
      } catch (err) {
        console.error(
          '[Stage6 Email] Fallo al enviar correo de recuperación SMTP:',
          err instanceof Error ? err.message : String(err)
        );
        return { delivered: false, mode: 'SMTP_ACTIVE' };
      }
    }

    return {
      delivered: false,
      mode: 'DEV_PREVIEW',
      previewCode: this.exposePreviewCode ? code : undefined,
    };
  }
}
