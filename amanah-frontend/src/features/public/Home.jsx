import { Link } from 'react-router-dom';
import orgConfig from '../../config/orgConfig';
import logo from '../../amanahlogo.webp';

export default function Home() {
  const { hero, context, impactAreas, principle, footerBlurb } = orgConfig;

  return (
    <div className="bg-white text-black font-sans">
      {/* SECTION 1: HERO */}
      <section className="py-32 px-6 md:px-12 lg:px-24">
        <h1 className="text-[#284D3D] text-5xl md:text-8xl font-black uppercase tracking-tighter leading-[0.9] mb-8">
          {(hero?.titleLines || []).map((line, idx) => (
            <span
              key={idx}
              className={idx === hero.accentLineIndex ? 'text-[#C5A059] block' : 'block'}
            >
              {line}
            </span>
          ))}
        </h1>
        <p className="max-w-xl text-lg md:text-xl text-gray-600 mb-12 leading-relaxed">
          {hero?.subtitle}
        </p>
        <Link
          to={hero?.ctaTo || '/vision'}
          className="inline-block px-10 py-4 bg-black text-white font-bold uppercase tracking-widest hover:bg-[#C5A059] transition-all duration-300"
        >
          {hero?.ctaLabel || 'Explore Vision & Mission'}
        </Link>
      </section>

      {/* SECTION 2: THE CONTEXT */}
      <section className="py-24 px-6 md:px-12 lg:px-24 bg-gray-50">
        <strong>
          <span className="text-[#284D3D] font-mono text-xs uppercase tracking-[0.2em] mb-6 block">
            {context?.badge}
          </span>
        </strong>
        <h2 className="text-4xl md:text-6xl font-black uppercase tracking-tighter leading-[0.95] mb-16">
          {(context?.heading || []).map((line, idx) => (
            <span key={idx} className="block">
              {line}
            </span>
          ))}
        </h2>
        <div className="grid md:grid-cols-2 gap-16 text-gray-700 text-lg">
          {(context?.paragraphs || []).map((text, idx) => (
            <p key={idx}>{text}</p>
          ))}
        </div>
      </section>

      {/* SECTION 3: IMPACT AREAS */}
      <section className="py-24 px-6 md:px-12 lg:px-24">
        <div className="flex flex-col md:flex-row md:items-end justify-between mb-16 gap-6">
          <h2 className="text-4xl md:text-6xl font-black uppercase tracking-tighter leading-[0.95]">
            Our
            <br />
            Impact Areas.
          </h2>
          <Link
            to="/timeline"
            className="text-[#C5A059] font-bold uppercase tracking-widest border-b-2 border-[#C5A059] pb-1 hover:text-black hover:border-black transition-all"
          >
            View All Programs →
          </Link>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
          {(impactAreas || []).map((item, index) => (
            <div key={index} className="group cursor-pointer">
              <div className="aspect-square overflow-hidden mb-4 bg-gray-100">
                {item.img && (
                  <img
                    src={item.img}
                    alt={item.title}
                    loading="lazy"
                    decoding="async"
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                  />
                )}
              </div>
              <p className="text-[#284D3D] text-[10px] uppercase font-bold tracking-widest mb-2">
                {item.desc}
              </p>
              <h3 className="text-xl font-bold uppercase tracking-tight">{item.title}</h3>
            </div>
          ))}
        </div>
      </section>

      {/* SECTION 4: PRINCIPLE */}
      <section className="py-24 px-6 md:px-12 lg:px-24 bg-[#0A0A0A] text-white">
        <p className="text-[#C5A059] font-mono text-sm uppercase tracking-widest mb-6">
          {principle?.label}
        </p>
        <blockquote className="max-w-3xl text-4xl md:text-6xl font-black uppercase tracking-tighter leading-[0.95] mb-12">
          {principle?.quote}
        </blockquote>
        <Link
          to={principle?.ctaTo || '/contact'}
          className="inline-block px-8 py-3 border border-white text-white font-bold uppercase tracking-widest hover:bg-white hover:text-black transition-all"
        >
          {principle?.ctaLabel || 'Get Involved'}
        </Link>
      </section>

      {/* FOOTER */}
      <footer className="py-24 px-6 md:px-12 lg:px-24 border-t border-gray-100">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-12 text-sm uppercase tracking-widest font-bold">
          <div className="col-span-2 md:col-span-1">
            <div className="flex items-center gap-3 mb-6">
              <img
                src={logo}
                alt={`${orgConfig.name} Logo`}
                loading="lazy"
                decoding="async"
                className="h-12 w-auto object-contain"
              />
              <h4 className="font-black uppercase tracking-widest leading-tight">
                <span className="text-[#284D3D]">{orgConfig.firstWord}</span>
                <br />
                <span className="text-[#C5A059]">{orgConfig.secondWord}</span>
              </h4>
            </div>
            <p className="text-gray-500 normal-case font-normal leading-relaxed">{footerBlurb}</p>
          </div>
          <div>
            <h5 className="mb-6 text-gray-400">Governance</h5>
            <div className="flex flex-col gap-4">
              <Link to="/donate" className="hover:text-[#C5A059] transition">
                Donate Portal
              </Link>
              <Link to="/terms" className="hover:text-[#C5A059] transition">
                Terms & Conditions
              </Link>
              <Link to="/timeline" className="hover:text-[#C5A059] transition">
                Achievements
              </Link>
            </div>
          </div>
          <div>
            <h5 className="mb-6 text-gray-400">Resources</h5>
            <div className="flex flex-col gap-4">
              <Link to="/privacy" className="hover:text-[#C5A059] transition">
                Privacy Policy
              </Link>
              <Link to="/contact" className="hover:text-[#C5A059] transition">
                Contact
              </Link>
            </div>
          </div>
          <div>
            <h5 className="mb-6 text-gray-400">About</h5>
            <Link to="/vision" className="hover:text-[#C5A059] transition">
              Our Vision
            </Link>
            <div className="mt-4"></div>
            <Link to="/council" className="hover:text-[#C5A059] transition">
              Council
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
