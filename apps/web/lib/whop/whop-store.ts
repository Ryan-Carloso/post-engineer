import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.gen';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import type { DisputeLedgerEntry } from '@/lib/whop/whop-core';

export type WhopConnectionRow = Database['public']['Tables']['whop_connections']['Row'];
export type WhopIntentRow = Database['public']['Tables']['whop_creation_intents']['Row'];
export type WhopLinkRow = Database['public']['Tables']['whop_checkout_links']['Row'];
export type WhopLedgerInsert = Omit<Database['public']['Tables']['whop_ledger']['Insert'], 'amount'> & { amount: string };

export interface WhopLedgerRow {
  id: string;
  owner_id: string | null;
  persona_id: string | null;
  business_id: string | null;
  post_id: string | null;
  payment_id: string | null;
  membership_id: string | null;
  kind: string;
  billing_reason: string | null;
  status: string | null;
  amount: string;
  currency: string;
  credited: boolean;
  created_at: string;
}

const LEDGER_COLUMNS =
  'id, owner_id, persona_id, business_id, post_id, payment_id, membership_id, kind, billing_reason, status, amount::text, currency, credited, created_at';

export class WhopStore {
  private readonly supabase: SupabaseClient<Database>;

  constructor(supabase: SupabaseClient<Database> = createSupabaseServiceClient()) {
    this.supabase = supabase;
  }

  async personaOwner(personaId: string): Promise<string | null> {
    const { data, error } = await this.supabase.from('personas').select('user_id').eq('id', personaId).maybeSingle();
    if (error) throw error;
    return data?.user_id ?? null;
  }

  async personaIdsOwnedBy(ownerId: string, personaIds: string[]): Promise<string[]> {
    if (personaIds.length === 0) return [];
    const { data, error } = await this.supabase
      .from('personas')
      .select('id')
      .eq('user_id', ownerId)
      .in('id', personaIds);
    if (error) throw error;
    return (data === null ? [] : data).map((row) => row.id);
  }

  async postOwnerAndPersona(postId: string): Promise<{ ownerId: string; personaId: string | null } | null> {
    const { data, error } = await this.supabase
      .from('scheduled_posts')
      .select('user_id, schedule_id')
      .eq('id', postId)
      .maybeSingle();
    if (error) throw error;
    if (data === null) return null;
    const { data: schedule, error: scheduleError } = await this.supabase
      .from('schedules')
      .select('persona_id')
      .eq('id', data.schedule_id)
      .maybeSingle();
    if (scheduleError) throw scheduleError;
    return { ownerId: data.user_id, personaId: schedule?.persona_id ?? null };
  }

  async connectionForPersona(personaId: string): Promise<WhopConnectionRow | null> {
    const { data, error } = await this.supabase
      .from('whop_connections')
      .select('*')
      .eq('persona_id', personaId)
      .maybeSingle();
    if (error) throw error;
    return data;
  }

  async connectionForBusiness(businessId: string): Promise<WhopConnectionRow | null> {
    const { data, error } = await this.supabase
      .from('whop_connections')
      .select('*')
      .eq('business_id', businessId)
      .maybeSingle();
    if (error) throw error;
    return data;
  }

  async connectionsForOwner(ownerId: string): Promise<WhopConnectionRow[]> {
    const { data, error } = await this.supabase.from('whop_connections').select('*').eq('owner_id', ownerId);
    if (error) throw error;
    return data === null ? [] : data;
  }

  async allConnections(): Promise<WhopConnectionRow[]> {
    const { data, error } = await this.supabase.from('whop_connections').select('*').eq('status', 'connected');
    if (error) throw error;
    return data === null ? [] : data;
  }

  async upsertConnection(row: Database['public']['Tables']['whop_connections']['Insert']): Promise<WhopConnectionRow> {
    const { data, error } = await this.supabase
      .from('whop_connections')
      .upsert(row, { onConflict: 'persona_id' })
      .select('*')
      .single();
    if (error) throw error;
    return data;
  }

  async rotateTokensCas(personaId: string, previousEncrypted: string, nextEncrypted: string): Promise<boolean> {
    const { data, error } = await this.supabase
      .from('whop_connections')
      .update({ encrypted_tokens: nextEncrypted, status: 'connected', updated_at: new Date().toISOString() })
      .eq('persona_id', personaId)
      .eq('encrypted_tokens', previousEncrypted)
      .select('id');
    if (error) throw error;
    return (data?.length ?? 0) === 1;
  }

  async markNeedsReconnect(personaId: string): Promise<void> {
    const { error } = await this.supabase
      .from('whop_connections')
      .update({ status: 'needs_reconnect', updated_at: new Date().toISOString() })
      .eq('persona_id', personaId);
    if (error) throw error;
  }

  async deleteConnection(personaId: string): Promise<void> {
    const { error } = await this.supabase.from('whop_connections').delete().eq('persona_id', personaId);
    if (error) throw error;
  }

  async pickVariant(personaId: string, variantId: string, productId: string | null): Promise<void> {
    const { error } = await this.supabase
      .from('whop_connections')
      .update({ picked_variant_id: variantId, picked_product_id: productId, updated_at: new Date().toISOString() })
      .eq('persona_id', personaId);
    if (error) throw error;
  }

  async saveOAuthState(row: Database['public']['Tables']['whop_oauth_states']['Insert']): Promise<void> {
    const { error } = await this.supabase.from('whop_oauth_states').insert(row);
    if (error) throw error;
  }

  async consumeOAuthState(stateHash: string, ownerId: string) {
    const { data, error } = await this.supabase
      .from('whop_oauth_states')
      .delete()
      .eq('state_hash', stateHash)
      .eq('owner_id', ownerId)
      .select('*')
      .maybeSingle();
    if (error) throw error;
    return data;
  }

  async intentFor(personaId: string, slug: string): Promise<WhopIntentRow | null> {
    const { data, error } = await this.supabase
      .from('whop_creation_intents')
      .select('*')
      .eq('persona_id', personaId)
      .eq('slug', slug)
      .maybeSingle();
    if (error) throw error;
    return data;
  }

  async insertIntent(row: Database['public']['Tables']['whop_creation_intents']['Insert']): Promise<WhopIntentRow> {
    const { data, error } = await this.supabase.from('whop_creation_intents').insert(row).select('*').single();
    if (error) throw error;
    return data;
  }

  async deleteIntent(id: string): Promise<void> {
    const { error } = await this.supabase.from('whop_creation_intents').delete().eq('id', id);
    if (error) throw error;
  }

  async updateIntent(id: string, patch: Database['public']['Tables']['whop_creation_intents']['Update']): Promise<void> {
    const { error } = await this.supabase
      .from('whop_creation_intents')
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', id);
    if (error) throw error;
  }

  async linkForPostVariant(postId: string, variantId: string): Promise<WhopLinkRow | null> {
    const { data, error } = await this.supabase
      .from('whop_checkout_links')
      .select('*')
      .eq('post_id', postId)
      .eq('variant_id', variantId)
      .maybeSingle();
    if (error) throw error;
    return data;
  }

  async linkForCheckout(checkoutConfigurationId: string): Promise<WhopLinkRow | null> {
    const { data, error } = await this.supabase
      .from('whop_checkout_links')
      .select('*')
      .eq('checkout_configuration_id', checkoutConfigurationId)
      .maybeSingle();
    if (error) throw error;
    return data;
  }

  async insertLink(row: Database['public']['Tables']['whop_checkout_links']['Insert']): Promise<WhopLinkRow> {
    const { data, error } = await this.supabase.from('whop_checkout_links').insert(row).select('*').single();
    if (error) throw error;
    return data;
  }

  async insertLedger(row: WhopLedgerInsert): Promise<boolean> {
    const { error } = await this.supabase.from('whop_ledger').insert(row as unknown as Database['public']['Tables']['whop_ledger']['Insert']);
    if (error === null) return true;
    if (error.code === '23505') return false;
    throw error;
  }

  async ledgerForMembership(membershipId: string): Promise<WhopLedgerRow | null> {
    const { data, error } = await this.supabase
      .from('whop_ledger')
      .select(LEDGER_COLUMNS)
      .eq('membership_id', membershipId)
      .eq('credited', true)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data as WhopLedgerRow | null;
  }

  async ledgerForPayment(paymentId: string): Promise<WhopLedgerRow | null> {
    const { data, error } = await this.supabase
      .from('whop_ledger')
      .select(LEDGER_COLUMNS)
      .eq('payment_id', paymentId)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data as WhopLedgerRow | null;
  }

  async ledgerForDispute(disputeId: string, businessId: string | null): Promise<DisputeLedgerEntry[]> {
    const rows = this.supabase.from('whop_ledger').select('kind, status, amount::text').eq('dispute_id', disputeId);
    const { data, error } = await (businessId === null ? rows.is('business_id', null) : rows.eq('business_id', businessId));
    if (error) throw error;
    return (data === null ? [] : data) as DisputeLedgerEntry[];
  }

  async applyPendingAdjustments(paymentId: string, ownerId: string, personaId: string, postId: string): Promise<void> {
    const { error } = await this.supabase
      .from('whop_ledger')
      .update({ owner_id: ownerId, persona_id: personaId, post_id: postId, credited: true, pending_adjustment: false })
      .eq('payment_id', paymentId)
      .eq('pending_adjustment', true);
    if (error) throw error;
  }

  async salesRows(input: {
    personaIds: string[];
    postId?: string;
    sinceIso: string;
    untilIso?: string;
    limit: number;
    offset?: number;
  }): Promise<WhopLedgerRow[]> {
    if (input.personaIds.length === 0) return [];
    let query = this.supabase
      .from('whop_ledger')
      .select(LEDGER_COLUMNS)
      .in('persona_id', input.personaIds)
      .gte('created_at', input.sinceIso)
      .order('created_at', { ascending: false });
    query = input.offset === undefined
      ? query.limit(input.limit)
      : query.range(input.offset, input.offset + input.limit - 1);
    if (input.postId !== undefined) query = query.eq('post_id', input.postId);
    if (input.untilIso !== undefined) query = query.lt('created_at', input.untilIso);
    const { data, error } = await query;
    if (error) throw error;
    return (data === null ? [] : data) as WhopLedgerRow[];
  }

  async recordWebhookEvent(webhookId: string, eventType: string, businessId: string | null): Promise<boolean> {
    const { error } = await this.supabase
      .from('whop_webhook_events')
      .insert({ webhook_id: webhookId, event_type: eventType, business_id: businessId, success: false });
    if (error === null) return true;
    if (error.code !== '23505') throw error;
    const { data, error: readError } = await this.supabase
      .from('whop_webhook_events')
      .select('success')
      .eq('webhook_id', webhookId)
      .maybeSingle();
    if (readError) throw readError;
    return data?.success !== true;
  }

  async markWebhookProcessed(webhookId: string): Promise<void> {
    const { error } = await this.supabase
      .from('whop_webhook_events')
      .update({ success: true })
      .eq('webhook_id', webhookId);
    if (error) throw error;
  }
}
