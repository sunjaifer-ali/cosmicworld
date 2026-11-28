import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { cancelPlay, editSavedPlay, listPlay, removeSavedPlay, savePlayRate, startPlay, stopPlay } from "@/lib/play.functions";
import { errorText, formatInr, longDate, playCharge, playClock, sanitizeAmountInput, todayISO, type Payment } from "@/lib/ledger";
import { cn } from "@/lib/cn";

type OpenPlay = {
  id: number;
  station: number;
  customer: string;
  mobile: string;
  rate: number;
  startedAt: string;
};

export function PlayDesk({ admin }: { admin: boolean }) {
  const queryClient = useQueryClient();
  const [listDate, setListDate] = useState(todayISO);
  const query = useQuery({
    queryKey: ["play", listDate],
    queryFn: () => listPlay({ data: { date: listDate } }),
    refetchInterval: 15_000,
  });
  const open = query.data?.open ?? [];
  const done = query.data?.done ?? [];
  const rate = query.data?.rate ?? 80;
  const free = [1, 2, 3].filter((station) => !open.some((row) => row.station === station));
  const [station, setStation] = useState("1");
  const [name, setName] = useState("");
  const [mobile, setMobile] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (free.length > 0 && !free.includes(Number(station))) setStation(String(free[0]));
  }, [free, station]);

  const start = useMutation({
    mutationFn: () =>
      startPlay({
        data: { station: Number(station), customer: name.trim(), mobile: mobile.trim() || undefined },
      }),
    onSuccess: async () => {
      setName("");
      setMobile("");
      setError("");
      await queryClient.invalidateQueries({ queryKey: ["play"] });
    },
    onError: (cause) => setError(errorText(cause, "Could not start that station.")),
  });

  return (
    <section className="mt-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-display text-2xl leading-tight tracking-tight">Play</h2>
        <p className="text-sm text-muted">{formatInr(String(rate))} an hour</p>
      </div>
      {admin ? <RateBox rate={rate} /> : null}

      <form
        className="mt-3 rounded-xl border border-line bg-card p-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim()) {
            setError("Enter the name");
            return;
          }
          if (free.length === 0) {
            setError("All stations are playing");
            return;
          }
          start.mutate();
        }}
      >
        <label className="block text-sm font-medium">
          Station
          <select
            value={station}
            onChange={(event) => setStation(event.target.value)}
            className="mt-1 h-12 w-full rounded-xl border border-line bg-wash px-3 text-base"
          >
            {[1, 2, 3].map((item) => (
              <option key={item} value={item} disabled={!free.includes(item)}>
                Station {item}
                {free.includes(item) ? "" : " · playing"}
              </option>
            ))}
          </select>
        </label>
        <label className="mt-3 block text-sm font-medium">
          Name
          <input
            value={name}
            placeholder="Customer name"
            onChange={(event) => setName(event.target.value.slice(0, 40))}
            className="mt-1 h-12 w-full rounded-xl border border-line bg-wash px-3 text-base outline-none"
          />
        </label>
        <label className="mt-3 block text-sm font-medium">
          Mobile
          <input
            inputMode="numeric"
            value={mobile}
            placeholder="Optional"
            onChange={(event) => setMobile(event.target.value.replace(/\D/g, "").slice(0, 10))}
            className="mt-1 h-12 w-full rounded-xl border border-line bg-wash px-3 text-base outline-none"
          />
        </label>
        {error ? <p className="mt-2 text-sm text-danger">{error}</p> : null}
        <button
          type="submit"
          disabled={start.isPending || free.length === 0}
          className="mt-3 h-12 w-full rounded-xl bg-ink text-base font-semibold text-paper disabled:opacity-50"
        >
          {start.isPending ? "Starting…" : "Start"}
        </button>
        <p className="mt-2 text-sm text-muted">One minute is the least. Mobile is not needed.</p>
      </form>

      {open.length > 0 ? (
        <div className="mt-4 grid gap-3">
          {open.map((play) => (
            <Running key={play.id} play={play} />
          ))}
        </div>
      ) : null}

      <div className="mt-4 flex items-center justify-between gap-2">
        <h3 className="font-display text-xl">Saved plays</h3>
        <input
          type="date"
          value={listDate}
          max={todayISO()}
          aria-label="Play date"
          onChange={(event) => {
            if (event.target.value) setListDate(event.target.value);
          }}
          className="h-11 rounded-xl border border-line bg-card px-3 text-sm"
        />
      </div>
      <p className="mt-1 text-sm text-muted">{listDate === todayISO() ? "Today" : longDate(listDate)}</p>
      {done.length > 0 ? (
        <ul className="mt-2 divide-y divide-line overflow-hidden rounded-xl border border-line bg-card">
          {done.map((row) => (
            <SavedPlay key={row.id} row={row} admin={admin} />
          ))}
        </ul>
      ) : (
        <p className="mt-2 rounded-xl border border-dashed border-line bg-card px-4 py-3 text-sm text-muted">No saved plays on this day.</p>
      )}
      {query.isError ? <p className="mt-3 text-sm text-danger">{errorText(query.error, "Could not load the stations.")}</p> : null}
    </section>
  );
}

function SavedPlay({
  row,
  admin,
}: {
  row: { id: number; station: number; customer: string; mobile: string; amount: string; payment: string };
  admin: boolean;
}) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState(row.amount.replace(/\.00$/, ""));
  const [payment, setPayment] = useState<Payment>(row.payment === "gpay" ? "gpay" : "cash");
  const [error, setError] = useState("");
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["play"] });
    await queryClient.invalidateQueries({ queryKey: ["day"] });
    await queryClient.invalidateQueries({ queryKey: ["books"] });
  };
  const save = useMutation({
    mutationFn: () => editSavedPlay({ data: { id: row.id, amount, payment } }),
    onSuccess: async () => {
      setEditing(false);
      setError("");
      await refresh();
    },
    onError: (cause) => setError(errorText(cause, "Could not change that play.")),
  });
  const remove = useMutation({
    mutationFn: () => removeSavedPlay({ data: { id: row.id } }),
    onSuccess: refresh,
    onError: (cause) => setError(errorText(cause, "Could not remove that play.")),
  });
  return (
    <li className="px-4 py-3 text-sm">
      <div className="flex items-center justify-between gap-3">
        <span>
          Station {row.station} · {row.customer}
          {row.mobile ? ` · ${row.mobile}` : ""}
        </span>
        <span className="tabular-nums">
          {formatInr(row.amount)} {row.payment === "gpay" ? "GPay" : "Cash"}
        </span>
      </div>
      {admin && !editing ? (
        <div className="mt-2 flex gap-2">
          <button type="button" onClick={() => setEditing(true)} className="h-9 rounded-lg bg-wash px-3 text-sm font-medium">
            Change
          </button>
          <button
            type="button"
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
            className="h-9 rounded-lg px-3 text-sm font-medium text-muted disabled:opacity-50"
          >
            Remove
          </button>
        </div>
      ) : null}
      {admin && editing ? (
        <div className="mt-2">
          <input
            inputMode="decimal"
            value={amount}
            aria-label="Amount"
            onChange={(event) => setAmount(sanitizeAmountInput(event.target.value))}
            className="h-11 w-full rounded-xl border border-line bg-wash px-3 text-xl tabular-nums outline-none"
          />
          <div className="mt-2 grid grid-cols-2 gap-2">
            {(["cash", "gpay"] as const).map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setPayment(item)}
                className={cn("h-10 rounded-sm text-sm font-medium", payment === item ? "bg-ink text-paper" : "bg-wash")}
              >
                {item === "cash" ? "Cash" : "GPay"}
              </button>
            ))}
          </div>
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={() => setEditing(false)} className="h-10 flex-1 rounded-xl bg-wash text-sm font-medium">
              Cancel
            </button>
            <button
              type="button"
              disabled={save.isPending}
              onClick={() => save.mutate()}
              className="h-10 flex-1 rounded-xl bg-ink text-sm font-medium text-paper disabled:opacity-50"
            >
              Save
            </button>
          </div>
        </div>
      ) : null}
      {error ? <p className="mt-2 text-sm text-danger">{error}</p> : null}
    </li>
  );
}

function Running({ play }: { play: OpenPlay }) {
  const queryClient = useQueryClient();
  const [payment, setPayment] = useState<Payment>("cash");
  const [amount, setAmount] = useState("");
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const counted = playCharge(play.startedAt, play.rate, now);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["play"] });
    await queryClient.invalidateQueries({ queryKey: ["day"] });
    await queryClient.invalidateQueries({ queryKey: ["books"] });
  };
  const stop = useMutation({
    mutationFn: () =>
      stopPlay({
        data: { id: play.id, date: todayISO(), payment, amount: amount.trim() || counted },
      }),
    onSuccess: refresh,
    onError: (cause) => setError(errorText(cause, "Could not stop that play.")),
  });
  const cancel = useMutation({
    mutationFn: () => cancelPlay({ data: { id: play.id } }),
    onSuccess: refresh,
    onError: (cause) => setError(errorText(cause, "Could not cancel that play.")),
  });

  return (
    <article className="rounded-xl border border-line bg-card p-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-display text-xl">Station {play.station}</h3>
        <p className="text-sm font-medium">Playing</p>
      </div>
      <p className="mt-1 text-sm">
        {play.customer}
        {play.mobile ? ` · ${play.mobile}` : ""}
      </p>
      <div className="mt-3 flex items-end justify-between gap-3">
        <p className="font-display text-3xl tabular-nums">{playClock(play.startedAt, now)}</p>
        <p className="font-display text-3xl tabular-nums">{formatInr(counted)}</p>
      </div>
      <label className="mt-3 block text-sm font-medium">
        Final amount
        <input
          inputMode="decimal"
          value={amount}
          placeholder={counted.replace(/\.00$/, "")}
          onChange={(event) => setAmount(sanitizeAmountInput(event.target.value))}
          className="mt-1 h-12 w-full rounded-xl border border-line bg-wash px-3 text-xl tabular-nums outline-none"
        />
      </label>
      <p className="mt-1 text-sm text-muted">Change it for a hang, power cut, or any other reason. Leave it to keep the clock amount.</p>
      <div className="mt-3 grid grid-cols-2 gap-2" role="radiogroup" aria-label="Received as">
        {(["cash", "gpay"] as const).map((item) => (
          <button
            key={item}
            type="button"
            role="radio"
            aria-checked={payment === item}
            onClick={() => setPayment(item)}
            className={cn("h-11 rounded-sm text-sm font-medium", payment === item ? "bg-ink text-paper" : "bg-wash")}
          >
            {item === "cash" ? "Cash" : "GPay"}
          </button>
        ))}
      </div>
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          disabled={cancel.isPending}
          onClick={() => cancel.mutate()}
          className="h-12 flex-1 rounded-xl bg-wash text-sm font-medium disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={stop.isPending}
          onClick={() => stop.mutate()}
          className="h-12 flex-[2] rounded-xl bg-ink text-base font-semibold text-paper disabled:opacity-50"
        >
          {stop.isPending ? "Saving…" : "Stop and save"}
        </button>
      </div>
      {error ? <p className="mt-2 text-sm text-danger">{error}</p> : null}
    </article>
  );
}

function RateBox({ rate }: { rate: number }) {
  const queryClient = useQueryClient();
  const [value, setValue] = useState(String(rate));
  const [error, setError] = useState("");
  useEffect(() => setValue(String(rate)), [rate]);
  const save = useMutation({
    mutationFn: () => savePlayRate({ data: { rate: value } }),
    onSuccess: async () => {
      setError("");
      await queryClient.invalidateQueries({ queryKey: ["play"] });
    },
    onError: (cause) => setError(errorText(cause, "Could not save the rate.")),
  });
  return (
    <form
      className="mt-3 flex items-end gap-2 rounded-xl border border-line bg-card p-3"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <label className="flex-1 text-sm font-medium">
        Hourly rate
        <input
          inputMode="numeric"
          value={value}
          onChange={(event) => setValue(sanitizeAmountInput(event.target.value).replace(/\..*/, "").slice(0, 3))}
          className="mt-1 h-11 w-full rounded-xl border border-line bg-wash px-3 text-xl tabular-nums outline-none"
        />
      </label>
      <button type="submit" disabled={save.isPending} className="h-11 rounded-xl bg-ink px-4 text-sm font-semibold text-paper disabled:opacity-50">
        Save
      </button>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
    </form>
  );
}
