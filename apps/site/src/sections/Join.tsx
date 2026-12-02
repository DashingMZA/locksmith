import { Waitlist } from "../Waitlist";

export function Join({ joined, onJoined }: { joined: string | null; onJoined: (email: string) => void }) {
  return (
    <section id="join" className="site-join" aria-labelledby="join-title">
      <div className="site-wrap">
        <h2 id="join-title">
          <b>Be there</b> <span>when it opens.</span>
        </h2>
        <p className="site-lead">
          Locksmith is in the process of development. Join the waiting list and we will tell you when it is ready to
          try.
        </p>
        <Waitlist joined={joined} onJoined={onJoined} />
      </div>
    </section>
  );
}
