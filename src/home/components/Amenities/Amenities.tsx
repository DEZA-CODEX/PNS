import { Clock3, PartyPopper, UtensilsCrossed, Wine } from "lucide-react";
import { facilities } from "@/home/data/homeData";
const icons = [UtensilsCrossed, Wine, PartyPopper, Clock3];
export function Amenities() {
  return (
    <section
      aria-labelledby="home-facilities-title"
      className="bg-[var(--color-navy)] px-6 py-24 text-[var(--color-ivory)] lg:px-12 lg:py-28"
    >
      <div className="mx-auto max-w-[1320px]">
        <div className="mx-auto max-w-3xl text-center" data-home-reveal>
          <h2
            id="home-facilities-title"
            className="font-display text-[clamp(2.6rem,5.7vw,5.4rem)] leading-[0.96] text-[var(--color-ivory)]"
          >
            Discover the comforts <span className="italic text-gold">of your stay.</span>
          </h2>
          <div className="mx-auto mt-7 h-px w-16 bg-gold" aria-hidden="true" />
        </div>
        <div className="mt-14 grid grid-cols-1 gap-y-10 sm:grid-cols-2 lg:grid-cols-4 lg:gap-y-0">
          {facilities.map((item, i) => {
            const Icon = icons[i] ?? Clock3;
            return (
              <article
                key={item.name}
                className="group flex flex-col items-center px-6 text-center lg:border-r lg:border-gold/20 lg:last:border-r-0"
                data-home-reveal
              >
                <Icon
                  size={38}
                  strokeWidth={1.35}
                  className="mb-5 text-gold transition-transform duration-300 group-hover:-translate-y-1 motion-reduce:transform-none"
                  aria-hidden="true"
                />
                <h3 className="font-display text-3xl leading-tight text-[var(--color-ivory)]">
                  {item.name}
                </h3>
                <p className="mt-3 max-w-[24ch] text-sm leading-relaxed text-[#d1dde1]">
                  {item.detail}
                </p>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
