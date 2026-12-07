import { useEffect, useState } from 'react'
import Dj from './dj/Dj'
import Home from './home/Home'
import Lab from './lab/Lab'

const route = (): string => window.location.hash.replace(/^#\/?/, '')

function App(): React.JSX.Element {
  const [page, setPage] = useState(route)
  useEffect(() => {
    const onHash = (): void => setPage(route())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  if (page === 'lab') return <Lab />
  if (page === 'dj') return <Dj />
  return <Home />
}

export default App
