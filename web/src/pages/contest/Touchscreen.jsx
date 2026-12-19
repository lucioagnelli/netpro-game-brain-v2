import { useState } from 'react';
import { useParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import { Alert, Badge, Box, Button, FileButton, Group, Progress, SegmentedControl, SimpleGrid, Stack, Switch, Table, Text } from '@mantine/core';
import { IconUpload, IconTrash, IconExternalLink, IconRefresh, IconAlertTriangle, IconInfoCircle, IconCircleCheck, IconCircleX } from '@tabler/icons-react';
import { useApi, useAction } from '../../api.js';
import { Section, ConfirmButton } from '../../components/ui.jsx';
import { fmtDate, fmtDateTime, kioskScreenLabel } from '../../format.js';

const ACCEPT = 'video/mp4,video/webm,image/jpeg,image/png,image/webp';
const BY_EXT = { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const mb = (n) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toLocaleString('it-IT', { maximumFractionDigits: 1 })} MB`);
const duration = (s) => (s ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : '—');

/** Caricamento con avanzamento (fetch non lo fornisce): il file viene inviato così com'è, senza moduli. */
function uploadMedia(url, file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', file.type || BY_EXT[file.name.split('.').pop().toLowerCase()] || 'application/octet-stream');
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      let data = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        /* risposta non JSON */
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else reject(new Error(data?.error ?? `Errore ${xhr.status}`));
    };
    xhr.onerror = () => reject(new Error('Connessione interrotta durante il caricamento'));
    xhr.send(file);
  });
}

export default function Touchscreen({ contest }) {
  const { id } = useParams();
  const qc = useQueryClient();
  const { data } = useApi(['contest', id, 'kiosk'], `/contests/${id}/kiosk`);
  const { data: ts } = useApi(['touchscreen'], '/touchscreen', { refetchInterval: 5000 });
  const [progress, setProgress] = useState(null);
  const inv = [['contest', id], ['touchscreen']];
  const settings = useAction({ method: 'PUT', path: `/contests/${id}/kiosk`, invalidate: inv, success: 'Impostazione salvata' });
  const remove = useAction({ method: 'DELETE', path: `/contests/${id}/kiosk/cover`, invalidate: inv, success: 'Copertina rimossa' });
  const reload = useAction({ path: '/touchscreen/reload', success: 'Lo schermo si ricarica entro pochi secondi' });
  if (!data) return null;

  const onFile = async (file) => {
    if (!file) return;
    setProgress(0);
    try {
      await uploadMedia(`/api/contests/${id}/kiosk/cover`, file, setProgress);
      notifications.show({ color: 'teal', message: 'Copertina caricata: il touchscreen la mostra entro pochi secondi' });
      await Promise.all(inv.map((k) => qc.invalidateQueries({ queryKey: k })));
    } catch (e) {
      notifications.show({ color: 'red', title: 'Caricamento non riuscito', message: e.message, autoClose: 10000 });
    } finally {
      setProgress(null);
    }
  };

  const cover = data.cover;
  const info = cover?.info;
  const shown = ts?.contest?.id === contest.id;

  return (
    <Stack>
      <SimpleGrid cols={{ base: 1, md: 2 }}>
        <Section
          title="Copertina"
          description="Video in loop (o immagine) mostrato quando nessuno gioca. Toccando lo schermo si passa all'inserimento del codice."
        >
          <Group align="flex-start" wrap="nowrap" gap="lg">
            <Box className="kiosk-preview">
              {cover ? (
                cover.type === 'video' ? (
                  <video key={cover.url} src={cover.url} muted loop autoPlay playsInline />
                ) : (
                  <img src={cover.url} alt="" />
                )
              ) : (
                <div className="kiosk-preview-default">
                  <b>{contest.name}</b>
                  <span>{contest.venue}</span>
                </div>
              )}
              {(data.invite || !cover) && <div className="kiosk-preview-invite">Tocca lo schermo per giocare</div>}
            </Box>
            <Stack gap="sm" style={{ flex: 1 }}>
              {cover ? (
                <Table fz="sm" withRowBorders={false} verticalSpacing={2}>
                  <Table.Tbody>
                    <Row label="File" value={cover.name} />
                    <Row label="Tipo" value={cover.type === 'video' ? 'Video' : 'Immagine'} />
                    <Row label="Dimensione" value={mb(cover.size)} />
                    {info?.width && <Row label="Risoluzione" value={`${info.width} × ${info.height}`} />}
                    {info?.codec && <Row label="Codec" value={info.codec.toUpperCase()} />}
                    {cover.type === 'video' && <Row label="Durata" value={duration(info?.duration)} />}
                    <Row label="Caricato il" value={fmtDateTime(cover.uploaded_at)} />
                  </Table.Tbody>
                </Table>
              ) : (
                <Text size="sm" c="dimmed">
                  Nessuna copertina: il touchscreen mostra il nome del concorso su uno sfondo colorato.
                </Text>
              )}
              {progress != null ? (
                <div>
                  <Text size="sm" mb={4}>
                    {progress < 1 ? `Caricamento ${Math.round(progress * 100)}%` : 'Verifica del file…'}
                  </Text>
                  <Progress value={progress * 100} animated={progress >= 1} />
                </div>
              ) : (
                <Group gap="xs">
                  <FileButton onChange={onFile} accept={ACCEPT}>
                    {(props) => (
                      <Button {...props} leftSection={<IconUpload size={16} />}>
                        {cover ? 'Sostituisci' : 'Carica video o immagine'}
                      </Button>
                    )}
                  </FileButton>
                  {cover && (
                    <ConfirmButton
                      variant="light"
                      leftSection={<IconTrash size={16} />}
                      title="Rimuovere la copertina?"
                      message="Il file viene cancellato dal Raspberry e il touchscreen torna alla grafica di base."
                      confirmLabel="Rimuovi"
                      loading={remove.isPending}
                      onConfirm={() => remove.mutate()}
                    >
                      Rimuovi
                    </ConfirmButton>
                  )}
                </Group>
              )}
              <Text size="xs" c="dimmed">
                Consigliato: video MP4 (H.264), verticale 1080 × 1920, senza audio. Anche WebM, JPG, PNG o WebP. Massimo 500 MB.
              </Text>
            </Stack>
          </Group>
          {info?.warnings?.length > 0 && (
            <Alert mt="md" color="yellow" icon={<IconAlertTriangle size={16} />}>
              <Stack gap={4}>
                {info.warnings.map((w) => (
                  <Text key={w} size="sm">
                    {w}
                  </Text>
                ))}
              </Stack>
            </Alert>
          )}
          <Switch
            mt="md"
            checked={data.invite}
            disabled={settings.isPending}
            onChange={(e) => settings.mutate({ body: { invite: e.currentTarget.checked } })}
            label='Mostra la scritta "Tocca lo schermo per giocare" sopra la copertina'
            description="Disattivala se l'invito a toccare è già nel video."
          />
        </Section>

        <ResultScreen kind="win" data={data.win} contest={contest} inv={inv} />
        <ResultScreen kind="lose" data={data.lose} contest={contest} inv={inv} />
        <Section title="Schermo" description="Stato del touchscreen collegato al Raspberry.">
          {ts && (
            <Stack gap="sm">
              <Group gap="xs">
                {ts.ready ? <IconCircleCheck color="var(--mantine-color-teal-6)" /> : <IconCircleX color="var(--mantine-color-red-6)" />}
                <Text fw={600}>{ts.ready ? 'Pronto per giocare' : 'Fuori servizio'}</Text>
                {ts.locked > 0 && <Badge color="orange">Bloccato {ts.locked} s per codici errati</Badge>}
              </Group>
              {!ts.ready && (
                <Text size="sm" c="red">
                  {ts.message}
                </Text>
              )}
              <Alert color={shown ? 'teal' : 'gray'} icon={<IconInfoCircle size={16} />}>
                {shown
                  ? 'Il touchscreen sta mostrando questo concorso.'
                  : contest.end_date < (ts.now ?? '').slice(0, 10)
                    ? 'Questo concorso è concluso: il touchscreen mostra solo il concorso in corso.'
                    : `Il touchscreen mostra il concorso in corso oggi: questo comparirà dal ${fmtDate(contest.start_date)}.`}
              </Alert>
              <Text size="sm">
                Pagina attuale dello schermo del Raspberry: <b>{ts.screen ? kioskScreenLabel(ts.screen) : 'nessun dato'}</b>
                {ts.screen && (
                  <Text span size="xs" c="dimmed">
                    {' '}
                    dalle {ts.screen.since?.slice(11, 19)}
                  </Text>
                )}
              </Text>
              {ts.remote_screen && (
                <Text size="sm">
                  Browser di prova aperto: <b>{kioskScreenLabel(ts.remote_screen)}</b>
                  <Text span size="xs" c="dimmed">
                    {' '}
                    dalle {ts.remote_screen.since?.slice(11, 19)}
                  </Text>
                </Text>
              )}
              <Text size="sm" c="dimmed">
                Schermo del Raspberry: {ts.last_seen ? `ultimo contatto ${fmtDateTime(ts.last_seen)}` : 'nessun contatto dall\'avvio del server'}
              </Text>
              <Group gap="xs">
                <Button component="a" href="/kiosk" target="_blank" variant="light" leftSection={<IconExternalLink size={16} />}>
                  Apri il touchscreen
                </Button>
                <Button variant="default" leftSection={<IconRefresh size={16} />} loading={reload.isPending} onClick={() => reload.mutate()}>
                  Ricarica schermo
                </Button>
              </Group>
              <Text size="xs" c="dimmed">
                &quot;Apri il touchscreen&quot; mostra lo schermo in questo browser per le prove: le giocate sono vere (consumano i codici ed erogano i premi) e risultano
                nel registro con origine &quot;touchscreen-prova&quot;.
              </Text>
            </Stack>
          )}
        </Section>
      </SimpleGrid>
    </Stack>
  );
}

const RESULT = {
  win: { title: 'Schermata HAI VINTO', generated: 'CONGRATULAZIONI · HAI VINTO', file: 'hai-vinto' },
  lose: { title: 'Schermata NON HAI VINTO', generated: 'NON HAI VINTO · RITENTA', file: 'non-hai-vinto' },
};

/** Schermata di esito: generata dal touchscreen oppure video caricato. */
function ResultScreen({ kind, data, contest, inv }) {
  const { id } = useParams();
  const qc = useQueryClient();
  const [progress, setProgress] = useState(null);
  const [want, setWant] = useState(null); // 'video' scelto ma non ancora caricato
  const r = RESULT[kind];
  const settings = useAction({ method: 'PUT', path: `/contests/${id}/kiosk`, invalidate: inv, success: 'Impostazione salvata' });
  const remove = useAction({ method: 'DELETE', path: `/contests/${id}/kiosk/result/${kind}`, invalidate: inv, success: 'Video rimosso: la schermata torna generata dal touchscreen' });
  const mode = want ?? data.mode;
  const video = data.video;
  const info = video?.info;

  const onFile = async (file) => {
    if (!file) return;
    setProgress(0);
    try {
      await uploadMedia(`/api/contests/${id}/kiosk/result/${kind}`, file, setProgress);
      notifications.show({ color: 'teal', message: `Video caricato: il touchscreen lo usa dalla prossima giocata` });
      setWant(null);
      await Promise.all(inv.map((k) => qc.invalidateQueries({ queryKey: k })));
    } catch (e) {
      notifications.show({ color: 'red', title: 'Caricamento non riuscito', message: e.message, autoClose: 10000 });
    } finally {
      setProgress(null);
    }
  };
  const choose = (v) => {
    if (v === 'video' && !video) return setWant('video');
    setWant(null);
    settings.mutate({ body: { [`${kind}_mode`]: v } });
  };

  return (
    <Section
      title={r.title}
      description={
        kind === 'win'
          ? "Dopo il video si torna alla copertina, ma solo a premio erogato. Sopra il video compaiono lo stato dell'erogazione e, con premi diversi per pista, il nome del premio."
          : 'A fine video il touchscreen torna alla copertina.'
      }
    >
      <SegmentedControl
        mb="md"
        value={mode}
        onChange={choose}
        disabled={settings.isPending}
        data={[
          { value: 'generated', label: 'Generata dal touchscreen' },
          { value: 'video', label: 'Video caricato' },
        ]}
      />
      <Group align="flex-start" wrap="nowrap" gap="lg">
        <Box className="kiosk-preview">
          {mode === 'video' && video ? (
            <video key={video.url} src={video.url} muted loop autoPlay playsInline />
          ) : (
            <div className={`kiosk-preview-default kiosk-preview-${kind}`}>
              <b>{r.generated}</b>
              {kind === 'win' && contest.prize_mode === 'multi' && <span>«nome del premio»</span>}
            </div>
          )}
        </Box>
        <Stack gap="sm" style={{ flex: 1 }}>
          {mode === 'generated' && (
            <Text size="sm" c="dimmed">
              {kind === 'win'
                ? `Schermata animata con «CONGRATULAZIONI · HAI VINTO»${contest.prize_mode === 'multi' ? ' e il nome del premio' : ''}, poi «Ritira il tuo premio».`
                : 'Schermata con «NON HAI VINTO · RITENTA» per qualche secondo.'}
            </Text>
          )}
          {mode === 'video' && video && (
            <Table fz="sm" withRowBorders={false} verticalSpacing={2}>
              <Table.Tbody>
                <Row label="File" value={video.name} />
                <Row label="Dimensione" value={mb(video.size)} />
                {info?.width && <Row label="Risoluzione" value={`${info.width} × ${info.height}`} />}
                <Row label="Durata" value={duration(info?.duration)} />
                <Row label="Audio" value={info?.audio ? 'sì' : 'no'} />
                <Row label="Caricato il" value={fmtDateTime(video.uploaded_at)} />
              </Table.Tbody>
            </Table>
          )}
          {mode === 'video' &&
            (progress != null ? (
              <div>
                <Text size="sm" mb={4}>
                  {progress < 1 ? `Caricamento ${Math.round(progress * 100)}%` : 'Verifica del file…'}
                </Text>
                <Progress value={progress * 100} animated={progress >= 1} />
              </div>
            ) : (
              <Group gap="xs">
                <FileButton onChange={onFile} accept="video/mp4,video/webm">
                  {(props) => (
                    <Button {...props} leftSection={<IconUpload size={16} />}>
                      {video ? 'Sostituisci video' : 'Carica il video'}
                    </Button>
                  )}
                </FileButton>
                {video && (
                  <ConfirmButton
                    variant="light"
                    leftSection={<IconTrash size={16} />}
                    title="Rimuovere il video?"
                    message="Il file viene cancellato dal Raspberry e la schermata torna generata dal touchscreen."
                    confirmLabel="Rimuovi"
                    loading={remove.isPending}
                    onConfirm={() => remove.mutate()}
                  >
                    Rimuovi
                  </ConfirmButton>
                )}
              </Group>
            ))}
          {mode === 'video' && !video && (
            <Text size="xs" c="orange">
              Finché non carichi il video resta attiva la schermata generata dal touchscreen.
            </Text>
          )}
          {mode === 'video' && (
            <Text size="xs" c="dimmed">
              Video MP4 (H.264) o WebM, verticale 1080 × 1920, al massimo 60 secondi. L&apos;audio viene riprodotto.
            </Text>
          )}
        </Stack>
      </Group>
      {mode === 'video' && info?.warnings?.length > 0 && (
        <Alert mt="md" color="yellow" icon={<IconAlertTriangle size={16} />}>
          <Stack gap={4}>
            {info.warnings.map((w) => (
              <Text key={w} size="sm">
                {w}
              </Text>
            ))}
          </Stack>
        </Alert>
      )}
    </Section>
  );
}

function Row({ label, value }) {
  return (
    <Table.Tr>
      <Table.Td c="dimmed" w={110}>
        {label}
      </Table.Td>
      <Table.Td style={{ wordBreak: 'break-all' }}>{value}</Table.Td>
    </Table.Tr>
  );
}
