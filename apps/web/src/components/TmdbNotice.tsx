import logo from '../assets/tmdb.svg?no-inline';
import './TmdbNotice.css';

/**
 * Logo and notice are required by TMDB. The file is theirs and stays unchanged: https://www.themoviedb.org/about/logos-attribution
 * The sentence is the one of the API terms: https://www.themoviedb.org/api-terms-of-use
 */
export function TmdbNotice() {
  return (
    <div className="tmdb-notice">
      <img src={logo} alt="TMDB" width={77} height={10} />
      <p>This product uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.</p>
    </div>
  );
}
