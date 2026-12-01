import { ConflictError, NotFoundError, ValidationError } from '../core/errors';
import { isValidISODate } from '../core/dates';
import { newId, newRouteCode } from '../core/ids';
import { hasGlobalScope } from '../core/rbac';
import { cleanText } from '../core/validation';
import { BaseService, type ServiceDeps } from './base';

export type RouteStatus = 'planned' | 'in_progress' | 'completed' | 'cancelled';
export type StopStatus = 'pending' | 'paid' | 'partial' | 'no_pay' | 'rescheduled' | 'skipped';

interface RouteRow {
  id: string;
  code: string;
  route_date: string;
  collector_id: string;
  name: string | null;
  status: RouteStatus;
  created_at: string;
  created_by: string;
}

export interface RouteStopRecord {
  id: string;
  clientId: string;
  clientName: string;
  clientCode: string;
  phone: string;
  address: string;
  sector: string | null;
  lat: number | null;
  lng: number | null;
  loanId: string | null;
  loanCode: string | null;
  sortOrder: number;
  status: StopStatus;
  notes: string;
  visitedAt: string | null;
  collectedCents: number;
  dueCents: number;
  overdueDays: number;
}

export interface RouteRecord {
  id: string;
  code: string;
  routeDate: string;
  collectorId: string;
  collectorName: string;
  name: string;
  status: RouteStatus;
  stopsCount: number;
  visitedCount: number;
  collectedCents: number;
  expectedCents: number;
  createdAt: string;
}

export interface RouteDetail extends RouteRecord {
  stops: RouteStopRecord[];
}

export class RouteService extends BaseService {
  constructor(deps: ServiceDeps) {
    super(deps);
  }

  private async toRecord(row: RouteRow): Promise<RouteRecord> {
    const collector = await this.driver.get<{ display_name: string }>('SELECT display_name FROM users WHERE id = ?', [
      row.collector_id,
    ]);
    const stats = await this.driver.get<{ stops: number; visited: number; collected: number }>(
      `SELECT COUNT(*) AS stops,
              COALESCE(SUM(CASE WHEN status IN ('paid','partial','no_pay','rescheduled','skipped') THEN 1 ELSE 0 END), 0) AS visited,
              COALESCE(SUM(collected_cents), 0) AS collected
       FROM route_stops WHERE route_id = ?`,
      [row.id],
    );
    const expected = await this.driver.get<{ n: number }>(
      `SELECT COALESCE(SUM(
         CASE WHEN i.due_date <= ?
           THEN MAX(0, (i.principal_cents + i.interest_cents + i.fee_cents)
                     - (i.paid_principal_cents + i.paid_interest_cents + i.paid_fee_cents))
           ELSE 0 END), 0) AS n
       FROM route_stops s JOIN loans l ON l.id = s.loan_id JOIN installments i ON i.loan_id = l.id
       WHERE s.route_id = ?`,
      [row.route_date, row.id],
    );
    return {
      id: row.id,
      code: row.code,
      routeDate: row.route_date,
      collectorId: row.collector_id,
      collectorName: collector?.display_name ?? '',
      name: row.name ?? '',
      status: row.status,
      stopsCount: stats?.stops ?? 0,
      visitedCount: stats?.visited ?? 0,
      collectedCents: stats?.collected ?? 0,
      expectedCents: expected?.n ?? 0,
      createdAt: row.created_at,
    };
  }

  private assertRouteAccess(row: RouteRow): void {
    const actor = this.actor();
    if (!hasGlobalScope(actor.role) && row.collector_id !== actor.userId) {
      throw new NotFoundError('La ruta');
    }
  }

  async create(input: { routeDate: string; collectorId: string; name?: string }): Promise<RouteDetail> {
    this.actor('routes.manage');
    if (!isValidISODate(input.routeDate)) throw new ValidationError('Fecha de ruta inválida.');
    const collector = await this.driver.get<{ id: string; username: string; role: string; active: number }>(
      'SELECT id, username, role, active FROM users WHERE id = ?',
      [input.collectorId],
    );
    if (!collector || collector.role !== 'collector' || collector.active !== 1) {
      throw new ValidationError('El cobrador seleccionado no es válido.');
    }
    const existing = await this.driver.get<{ id: string }>(
      'SELECT id FROM routes WHERE route_date = ? AND collector_id = ?',
      [input.routeDate, input.collectorId],
    );
    if (existing) throw new ConflictError('Ya existe una ruta para ese cobrador en esa fecha.');

    const id = newId('rte');
    const name = cleanText(input.name ?? '', 80);

    await this.driver.transaction(async (tx) => {
      const code = newRouteCode(input.routeDate, collector.username);
      await tx.run(
        `INSERT INTO routes (id, code, route_date, collector_id, name, status, created_at, created_by)
         VALUES (?,?,?,?,?,?,?,?)`,
        [id, code, input.routeDate, input.collectorId, name || null, 'planned', this.nowIso(), this.actor().userId],
      );

      const stops = await tx.all<{ loan_id: string; client_id: string; due_date: string }>(
        `SELECT l.id AS loan_id, l.client_id, MIN(i.due_date) AS due_date
         FROM loans l JOIN installments i ON i.loan_id = l.id
         WHERE l.collector_id = ? AND l.status IN ('active','defaulted')
           AND i.due_date <= ?
           AND (i.principal_cents + i.interest_cents + i.fee_cents)
             > (i.paid_principal_cents + i.paid_interest_cents + i.paid_fee_cents)
         GROUP BY l.client_id
         ORDER BY due_date ASC`,
        [input.collectorId, input.routeDate],
      );
      let order = 1;
      for (const stop of stops) {
        await tx.run(
          `INSERT INTO route_stops (id, route_id, client_id, loan_id, sort_order, status)
           VALUES (?,?,?,?,?, 'pending')`,
          [newId('stp'), id, stop.client_id, stop.loan_id, order++],
        );
      }
      await this.audit(tx, 'route.create', 'route', id, {
        code,
        routeDate: input.routeDate,
        collectorId: input.collectorId,
        stops: stops.length,
      });
    });

    return this.get(id);
  }

  async get(routeId: string): Promise<RouteDetail> {
    this.actor('routes.view');
    const row = await this.driver.get<RouteRow>('SELECT * FROM routes WHERE id = ?', [routeId]);
    if (!row) throw new NotFoundError('La ruta');
    this.assertRouteAccess(row);
    const base = await this.toRecord(row);

    const stopRows = await this.driver.all<{
      id: string;
      client_id: string;
      loan_id: string | null;
      sort_order: number;
      status: StopStatus;
      notes_enc: string | null;
      visited_at: string | null;
      lat: number | null;
      lng: number | null;
      collected_cents: number;
      first_name: string;
      last_name: string;
      code: string;
      phone_enc: string;
      address_enc: string;
      sector_enc: string | null;
      client_lat: number | null;
      client_lng: number | null;
      loan_code: string | null;
    }>(
      `SELECT s.*, c.first_name, c.last_name, c.code, c.phone_enc, c.address_enc, c.sector_enc,
              c.lat AS client_lat, c.lng AS client_lng, l.code AS loan_code
       FROM route_stops s
       JOIN clients c ON c.id = s.client_id
       LEFT JOIN loans l ON l.id = s.loan_id
       WHERE s.route_id = ?
       ORDER BY s.sort_order ASC`,
      [routeId],
    );

    const asOf = this.today();
    const stops: RouteStopRecord[] = [];
    for (const stop of stopRows) {
      let dueCents = 0;
      let overdueDays = 0;
      if (stop.loan_id) {
        const due = await this.driver.get<{ n: number; first_due: string | null }>(
          `SELECT COALESCE(SUM(MAX(0, (principal_cents + interest_cents + fee_cents)
                    - (paid_principal_cents + paid_interest_cents + paid_fee_cents))), 0) AS n,
                  MIN(CASE WHEN due_date < ? AND (principal_cents + interest_cents + fee_cents)
                    > (paid_principal_cents + paid_interest_cents + paid_fee_cents) THEN due_date END) AS first_due
           FROM installments WHERE loan_id = ? AND due_date <= ?`,
          [asOf, stop.loan_id, asOf],
        );
        dueCents = due?.n ?? 0;
        if (due?.first_due) {
          const diff = Math.floor((Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${due.first_due}T00:00:00Z`)) / 86_400_000);
          overdueDays = Math.max(0, diff);
        }
      }
      stops.push({
        id: stop.id,
        clientId: stop.client_id,
        clientName: `${stop.first_name} ${stop.last_name}`.trim(),
        clientCode: stop.code,
        phone: await this.cipher.decrypt(stop.phone_enc),
        address: await this.cipher.decrypt(stop.address_enc),
        sector: await this.cipher.decryptOptional(stop.sector_enc),
        lat: stop.client_lat,
        lng: stop.client_lng,
        loanId: stop.loan_id,
        loanCode: stop.loan_code,
        sortOrder: stop.sort_order,
        status: stop.status,
        notes: (await this.cipher.decryptOptional(stop.notes_enc)) ?? '',
        visitedAt: stop.visited_at,
        collectedCents: stop.collected_cents,
        dueCents,
        overdueDays,
      });
    }

    return { ...base, stops };
  }

  async list(query: { routeDate?: string; collectorId?: string; status?: RouteStatus; limit?: number } = {}): Promise<RouteRecord[]> {
    const actor = this.actor('routes.view');
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (!hasGlobalScope(actor.role)) {
      where.push('collector_id = ?');
      params.push(actor.userId);
    } else if (query.collectorId) {
      where.push('collector_id = ?');
      params.push(query.collectorId);
    }
    if (query.routeDate) {
      if (!isValidISODate(query.routeDate)) throw new ValidationError('Fecha de ruta inválida.');
      where.push('route_date = ?');
      params.push(query.routeDate);
    }
    if (query.status) {
      where.push('status = ?');
      params.push(query.status);
    }
    const rows = await this.driver.all<RouteRow>(
      `SELECT * FROM routes ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY route_date DESC LIMIT ?`,
      [...params, Math.min(Math.max(query.limit ?? 30, 1), 100)],
    );
    return Promise.all(rows.map((row) => this.toRecord(row)));
  }

  /** Today's route for the signed-in collector, created on demand. */
  async todayForCollector(): Promise<RouteDetail | null> {
    const actor = this.actor('routes.view');
    const row = await this.driver.get<RouteRow>(
      'SELECT * FROM routes WHERE route_date = ? AND collector_id = ?',
      [this.today(), actor.userId],
    );
    return row ? this.get(row.id) : null;
  }

  async updateStop(
    stopId: string,
    input: { status: StopStatus; notes?: string; lat?: number | null; lng?: number | null },
  ): Promise<void> {
    const actor = this.actor('routes.view');
    const valid: StopStatus[] = ['pending', 'paid', 'partial', 'no_pay', 'rescheduled', 'skipped'];
    if (!valid.includes(input.status)) throw new ValidationError('Estado de visita inválido.');

    const row = await this.driver.get<{ id: string; route_id: string; status: StopStatus }>(
      'SELECT id, route_id, status FROM route_stops WHERE id = ?',
      [stopId],
    );
    if (!row) throw new NotFoundError('La visita');
    const route = await this.driver.get<RouteRow>('SELECT * FROM routes WHERE id = ?', [row.route_id]);
    if (!route) throw new NotFoundError('La ruta');
    this.assertRouteAccess(route);
    // Marking a stop as paid is a payment action, not just a route update.
    if (input.status === 'paid') {
      this.actor('payments.create');
    }
    if ((input.lat == null) !== (input.lng == null)) throw new ValidationError('Ubicación incompleta.');
    const notes = cleanText(input.notes ?? '', 300);
    const notesEnc = notes ? await this.cipher.encrypt(notes) : null;

    await this.driver.transaction(async (tx) => {
      await tx.run(
        `UPDATE route_stops SET status = ?, notes_enc = COALESCE(?, notes_enc), visited_at = ?, lat = ?, lng = ? WHERE id = ?`,
        [input.status, notesEnc, this.nowIso(), input.lat ?? null, input.lng ?? null, stopId],
      );
      if (route.status === 'planned') {
        await tx.run("UPDATE routes SET status = 'in_progress' WHERE id = ?", [route.id]);
      }
      await this.audit(tx, 'route.stop_update', 'route_stop', stopId, {
        routeId: route.id,
        from: row.status,
        to: input.status,
      });
    });
  }

  async addStop(routeId: string, clientId: string, loanId: string | null = null): Promise<void> {
    this.actor('routes.manage');
    const route = await this.driver.get<RouteRow>('SELECT * FROM routes WHERE id = ?', [routeId]);
    if (!route) throw new NotFoundError('La ruta');
    if (route.status === 'completed' || route.status === 'cancelled') {
      throw new ConflictError('La ruta ya está cerrada.');
    }
    const client = await this.driver.get<{ id: string }>('SELECT id FROM clients WHERE id = ?', [clientId]);
    if (!client) throw new NotFoundError('El cliente');
    const duplicate = await this.driver.get<{ id: string }>(
      'SELECT id FROM route_stops WHERE route_id = ? AND client_id = ?',
      [routeId, clientId],
    );
    if (duplicate) throw new ConflictError('El cliente ya está en esta ruta.');
    const max = await this.driver.get<{ n: number }>('SELECT COALESCE(MAX(sort_order), 0) AS n FROM route_stops WHERE route_id = ?', [
      routeId,
    ]);
    await this.driver.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO route_stops (id, route_id, client_id, loan_id, sort_order, status) VALUES (?,?,?,?,?, 'pending')`,
        [newId('stp'), routeId, clientId, loanId, (max?.n ?? 0) + 1],
      );
      await this.audit(tx, 'route.stop_add', 'route', routeId, { clientId, loanId });
    });
  }

  async removeStop(stopId: string): Promise<void> {
    this.actor('routes.manage');
    const row = await this.driver.get<{ id: string; route_id: string; status: StopStatus }>(
      'SELECT id, route_id, status FROM route_stops WHERE id = ?',
      [stopId],
    );
    if (!row) throw new NotFoundError('La visita');
    if (row.status !== 'pending') throw new ConflictError('Solo se pueden quitar visitas pendientes.');
    await this.driver.transaction(async (tx) => {
      await tx.run('DELETE FROM route_stops WHERE id = ?', [stopId]);
      await this.audit(tx, 'route.stop_remove', 'route', row.route_id, { stopId });
    });
  }

  async setStatus(routeId: string, status: RouteStatus): Promise<void> {
    const actor = this.actor('routes.view');
    const route = await this.driver.get<RouteRow>('SELECT * FROM routes WHERE id = ?', [routeId]);
    if (!route) throw new NotFoundError('La ruta');
    this.assertRouteAccess(route);
    if (status === 'cancelled' && !hasGlobalScope(actor.role)) {
      throw new NotFoundError('La ruta');
    }
    await this.driver.transaction(async (tx) => {
      await tx.run('UPDATE routes SET status = ? WHERE id = ?', [status, routeId]);
      await this.audit(tx, 'route.status', 'route', routeId, { from: route.status, to: status });
    });
  }
}
