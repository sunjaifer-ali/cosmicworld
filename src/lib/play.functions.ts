import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { accountFromContext, requireCounter } from "@/lib/counter";
import { counterMiddleware } from "@/lib/counter-middleware";
import { getSql } from "@/lib/db";
import { canonicalAmount, dateSchema, paymentSchema, playCharge } from "@/lib/ledger";

const STATIONS = [1, 2, 3] as const;

const startInput = z.object({
  station: z.number().int().min(1).max(3),
  customer: z.string().trim().min(1, "Enter the customer name").max(40),
  mobile: z.string().trim().max(15).optional(),
});

const stopInput = z.object({
  id: z.number().int().positive(),
  date: dateSchema,
  payment: paymentSchema,
  amount: z.string().trim().optional(),
});

const cancelInput = z.object({ id: z.number().int().positive() });

const savedInput = z.object({
  id: z.number().int().positive(),
  amount: z.string().trim(),
  payment: paymentSchema,
});

const rateInput = z.object({
  rate: z.string().trim().regex(/^\d{1,3}$/, "Enter the hourly rate, like 80"),
});

type OpenRow = {
  id: unknown;
  station: number;
  customer: string;
  mobile: string | null;
  hourly_rate: number;
  started_at: string;
};

function asId(value: unknown): number {
  const id = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new Error("Could not save that play");
  return id;
}

async function hourlyRate(): Promise<number> {
  const sql = await getSql();
  const rows = await sql<{ hourly_rate: number }>`select hourly_rate from shop_settings where id = 1`;
  const rate = Number(rows[0]?.hourly_rate ?? 80);
  return rate > 0 && rate <= 500 ? rate : 80;
}

export const listPlay = createServerFn({ method: "GET" })
  .validator(z.object({ date: dateSchema }))
  .middleware([counterMiddleware])
  .handler(async ({ data, context }) => {
    requireCounter(accountFromContext(context));
    const sql = await getSql();
    const open = await sql<OpenRow>`
      select id, station, customer, mobile, hourly_rate,
             to_char(started_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as started_at
      from play_sessions
      where ended_at is null
      order by station
    `;
    const done = await sql<{
      id: unknown;
      station: number;
      customer: string;
      mobile: string | null;
      amount: unknown;
      payment: string;
      sale_id: unknown;
    }>`
      select id, station, customer, mobile, amount::text as amount, payment, sale_id
      from play_sessions
      where ended_at is not null
        and (ended_at at time zone 'Asia/Kolkata')::date = ${data.date}::date
      order by ended_at desc
      limit 12
    `;
    return {
      rate: await hourlyRate(),
      open: open.map((row) => ({
        id: asId(row.id),
        station: row.station,
        customer: row.customer,
        mobile: row.mobile?.trim() || "",
        rate: Number(row.hourly_rate),
        startedAt: row.started_at,
      })),
      done: done.map((row) => ({
        id: asId(row.id),
        station: row.station,
        customer: row.customer,
        mobile: typeof row.mobile === "string" ? row.mobile : "",
        amount: String(row.amount ?? "0.00"),
        payment: row.payment === "gpay" ? "gpay" : "cash",
        saleId: row.sale_id ? asId(row.sale_id) : null,
      })),
    };
  });

export const startPlay = createServerFn({ method: "POST" })
  .validator(startInput)
  .middleware([counterMiddleware])
  .handler(async ({ data, context }) => {
    requireCounter(accountFromContext(context));
    const sql = await getSql();
    const busy = await sql<{ id: unknown }>`
      select id from play_sessions where station = ${data.station} and ended_at is null limit 1
    `;
    if (busy[0]) throw new Error(`Station ${data.station} is already playing`);
    const rate = await hourlyRate();
    const mobile = data.mobile?.replace(/\D/g, "").slice(0, 10) || null;
    const rows = await sql<{ id: unknown }>`
      insert into play_sessions (station, customer, mobile, hourly_rate)
      values (${data.station}, ${data.customer.trim()}, ${mobile}, ${rate})
      returning id
    `;
    return { id: asId(rows[0]?.id) };
  });

export const stopPlay = createServerFn({ method: "POST" })
  .validator(stopInput)
  .middleware([counterMiddleware])
  .handler(async ({ data, context }) => {
    requireCounter(accountFromContext(context));
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const rows = await tx<{
        id: unknown;
        station: number;
        customer: string;
        hourly_rate: number;
        started_at: string;
      }>`
        select id, station, customer, hourly_rate,
               to_char(started_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as started_at
        from play_sessions
        where id = ${data.id} and ended_at is null
        for update
        limit 1
      `;
      const play = rows[0];
      if (!play) throw new Error("That play has already stopped");
      const counted = canonicalAmount(playCharge(play.started_at, Number(play.hourly_rate)));
      const typed = data.amount?.trim() ? canonicalAmount(data.amount) : counted;
      if (!typed) throw new Error("Enter the final amount, like 40 or 80");
      const sale = await tx<{ id: unknown }>`
        insert into sales (sale_date, category, amount, payment)
        values (${data.date}::date, 'gaming', ${typed}::numeric, ${data.payment})
        returning id
      `;
      const closed = await tx<{ id: unknown }>`
        update play_sessions
        set ended_at = now(), amount = ${typed}::numeric, payment = ${data.payment}, sale_id = ${asId(sale[0]?.id)}
        where id = ${data.id} and ended_at is null
        returning id
      `;
      if (!closed[0]) throw new Error("That play has already stopped");
      return { amount: typed, station: play.station, customer: play.customer };
    });
  });

export const cancelPlay = createServerFn({ method: "POST" })
  .validator(cancelInput)
  .middleware([counterMiddleware])
  .handler(async ({ data, context }) => {
    requireCounter(accountFromContext(context));
    const sql = await getSql();
    const rows = await sql<{ id: unknown }>`
      delete from play_sessions where id = ${data.id} and ended_at is null returning id
    `;
    if (!rows[0]) throw new Error("That play has already stopped");
    return { id: asId(rows[0].id) };
  });

export const editSavedPlay = createServerFn({ method: "POST" })
  .validator(savedInput)
  .middleware([counterMiddleware])
  .handler(async ({ data, context }) => {
    requireCounter(accountFromContext(context), true);
    const amount = canonicalAmount(data.amount);
    if (!amount) throw new Error("Enter the amount, like 40 or 80");
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const rows = await tx<{ id: unknown; sale_id: unknown }>`
        select id, sale_id from play_sessions where id = ${data.id} and ended_at is not null for update limit 1
      `;
      const play = rows[0];
      if (!play) throw new Error("That play is already gone");
      await tx`
        update play_sessions set amount = ${amount}::numeric, payment = ${data.payment} where id = ${data.id}
      `;
      if (play.sale_id) {
        await tx`
          update sales set amount = ${amount}::numeric, payment = ${data.payment}
          where id = ${asId(play.sale_id)} and category = 'gaming'
        `;
      }
      return { id: asId(play.id), amount };
    });
  });

export const removeSavedPlay = createServerFn({ method: "POST" })
  .validator(cancelInput)
  .middleware([counterMiddleware])
  .handler(async ({ data, context }) => {
    requireCounter(accountFromContext(context), true);
    const sql = await getSql();
    return sql.transaction(async (tx) => {
      const rows = await tx<{ id: unknown; sale_id: unknown }>`
        select id, sale_id from play_sessions where id = ${data.id} and ended_at is not null for update limit 1
      `;
      const play = rows[0];
      if (!play) throw new Error("That play is already gone");
      if (play.sale_id) {
        await tx`delete from sales where id = ${asId(play.sale_id)} and category = 'gaming'`;
      }
      await tx`delete from play_sessions where id = ${data.id}`;
      return { id: asId(play.id) };
    });
  });

export const savePlayRate = createServerFn({ method: "POST" })
  .validator(rateInput)
  .middleware([counterMiddleware])
  .handler(async ({ data, context }) => {
    requireCounter(accountFromContext(context), true);
    const rate = Number(data.rate);
    if (!Number.isInteger(rate) || rate < 1 || rate > 500) throw new Error("Enter a rate from 1 to 500");
    const sql = await getSql();
    await sql`
      insert into shop_settings (id, hourly_rate)
      values (1, ${rate})
      on conflict (id) do update set hourly_rate = excluded.hourly_rate
    `;
    return { rate };
  });

export const PLAY_STATIONS = STATIONS;
