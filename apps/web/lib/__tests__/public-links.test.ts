import { describe, expect, it } from 'vitest';
import { WHATSAPP_GROUP_URL, WHATSAPP_NUMBER, whatsappUrl } from '@/lib/public-links';

describe('public links', () => {
  it('points WhatsApp at the built-in number without a message', () => {
    expect(WHATSAPP_NUMBER).toBe('351962248268');
    expect(whatsappUrl()).toBe('https://wa.me/351962248268');
  });

  it('percent-encodes the message', () => {
    expect(whatsappUrl('olá mundo!')).toBe('https://wa.me/351962248268?text=ol%C3%A1%20mundo!');
  });

  it('keeps an empty message as an explicit text parameter', () => {
    expect(whatsappUrl('')).toBe('https://wa.me/351962248268?text=');
  });

  it('serves the WhatsApp group invite over https', () => {
    expect(WHATSAPP_GROUP_URL).toBe('https://chat.whatsapp.com/IyQlA8LhnQbH3Sno4NI5uG');
    expect(new URL(WHATSAPP_GROUP_URL).protocol).toBe('https:');
  });
});
