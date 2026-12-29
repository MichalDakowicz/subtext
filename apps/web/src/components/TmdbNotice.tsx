import logo from '../assets/tmdb.svg?no-inline';
import './TmdbNotice.css';

/** Logo and notice are required by TMDB. The file is theirs and stays unchanged: https://www.themoviedb.org/about/logos-attribution */
export function TmdbNotice() {
  return (
    <div className="tmdb-notice">
      <img src={logo} alt="TMDB" width={77} height={10} />
      <p>This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
    </div>
  );
}
