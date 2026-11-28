import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { cancelPlay, listPlay, savePlayRate, startPlay, stopPlay } from "@/lib/play.functions";
import { errorText, formatInr, playCharge, playClock, sanitizeAmountInput, todayISO, type Payment } from "@/lib/ledger";
import { cn } from "@/lib/cn";

type OpenPlay = {
  id: number;
  station: number;
  customer: string;
  rate: number;
  startedAt: string;
};

export function PlayDesk({ admin }: { admin: boolean }) {
  const query = useQuery({
    queryKey: ["play"],
    queryFn: () => listPlay({ data: { date: todayISO() } }),
    refetchInterval: 15_000,
  });
  const open = query.data?.open ?? [];
  const done = query.data?.done ?? [];
  const rate = query.data?.rate ?? 80;

  return (
    <section className="mt-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-display text-2xl leading-tight tracking-tight">Play</h2>
        <p className="text-sm text-muted">{formatInr(String(rate))} an hour</p>
      </div>
      {admin ? <RateBox rate={rate} /> : null}
      <div className="mt-3 grid gap-3">
        {[1, 2, 3].map((station) => (
          <Station
            key={station}
            station={station}
            play={open.find((row) => row.station === station) ?? null}
            rate={rate}
          />
        ))}
      </div>
      {done.length > 0 ? (
        <ul className="mt-4 divide-y divide-line overflow-hidden rounded-xl border border-line bg-card">
          {done.map((row) => (
            <li key={row.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
              <span>
                Station {row.station} · {row.customer}
              </span>
              <span className="tabular-nums">
                {formatInr(row.amount)} {row.payment === "gpay" ? "GPay" : "Cash"}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {query.isError ? <p className="mt-3 text-sm text-danger">{errorText(query.error, "Could not load the stations.")}</p> : null}
    </section>
  );
}

function Station({ station, play, rate }: { station: number; play: OpenPlay | null; rate: number }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [payment, setPayment] = useState<Payment>("cash");
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!play) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [play]);

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["play"] });
    await queryClient.invalidateQueries({ queryKey: ["day"] });
    await queryClient.invalidateQueries({ queryKey: ["books"] });
  };
  const start = useMutation({
    mutationFn: () => startPlay({ data: { station, customer: name.trim() } }),
    onSuccess: async () => {
      setName("");
      setError("");
      await refresh();
    },
    onError: (cause) => setError(errorText(cause, "Could not start that station.")),
  });
  const stop = useMutation({
    mutationFn: () => {
      if (!play) throw new Error("That station is free");
      return stopPlay({ data: { id: play.id, date: todayISO(), payment } });
    },
    onSuccess: async () => {
      setError("");
      await refresh();
    },
    onError: (cause) => setError(errorText(cause, "Could not stop that play.")),
  });
  const cancel = useMutation({
    mutationFn: () => {
      if (!play) throw new Error("That station is free");
      return cancelPlay({ data: { id: play.id } });
    },
    onSuccess: refresh,
    onError: (cause) => setError(errorText(cause, "Could not cancel that play.")),
  });

  return (
    <article className="rounded-xl border border-line bg-card p-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-display text-xl">Station {station}</h3>
        <p className={cn("text-sm font-medium", play ? "text-ink" : "text-muted")}>{play ? "Playing" : "Free"}</p>
      </div>
      {play ? (
        <>
          <p className="mt-1 text-sm">{play.customer}</p>
          <div className="mt-3 flex items-end justify-between gap-3">
            <p className="font-display text-3xl tabular-nums">{playClock(play.startedAt, now)}</p>
            <p className="font-display text-3xl tabular-nums">{formatInr(playCharge(play.startedAt, play.rate, now))}</p>
          </div>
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
        </>
      ) : (
        <form
          className="mt-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!name.trim()) {
              setError("Enter the customer name");
              return;
            }
            start.mutate();
          }}
        >
          <input
            value={name}
            placeholder="Customer name"
            onChange={(event) => setName(event.target.value.slice(0, 40))}
            className="h-12 w-full rounded-xl border border-line bg-wash px-3 text-base outline-none"
          />
          <button
            type="submit"
            disabled={start.isPending}
            className="mt-3 h-12 w-full rounded-xl bg-ink text-base font-semibold text-paper disabled:opacity-50"
          >
            {start.isPending ? "Starting…" : "Start"}
          </button>
        </form>
      )}
      {error ? <p className="mt-2 text-sm text-danger">{error}</p> : null}
      {!play ? <p className="mt-2 text-sm text-muted">{formatInr(String(rate))} an hour. One minute is the least.</p> : null}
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
      className="mt-3 flex items-center gap-2 rounded-xl border border-line bg-card p-3"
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
      <button type="submit" disabled={save.isPending} className="mt-5 h-11 rounded-xl bg-ink px-4 text-sm font-semibold text-paper disabled:opacity-50">
        Save
      </button>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
    </form>
  );
}
