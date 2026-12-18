import { Camera, Clock3, MapPin, Sun } from 'lucide-react';
import { Wordmark } from './studio';
import './auth.css';

export function AuthFrame({ children }: { children: React.ReactNode }) {
  return <main className="auth">
    <div className="auth-art" aria-hidden="true">
      <span className="tile"><Sun/></span>
      <span className="tile"><MapPin/></span>
      <span className="tile"><Clock3/></span>
      <span className="tile"><Camera/></span>
    </div>
    <section className="panel">
      <Wordmark/>
      {children}
    </section>
  </main>;
}
