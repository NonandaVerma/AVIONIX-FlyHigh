/**
 * Watch what the hardware is actually publishing.
 *
 * The first thing to run when the simulator says it is connected but nothing
 * moves. It answers the only question that matters at that point: is the panel
 * publishing at all, and what is in the payload?
 *
 * Three failures look identical from inside the browser and are told apart
 * here in seconds:
 *
 *   - 0 messages          the sketch is not running, or is not connected
 *   - messages, odd shape the sketch publishes different field names
 *   - messages, sane      the problem is downstream, in the mapper or the UI
 *
 * NOTE ON ACCOUNTS: the publisher account is publish-only by topic ACL, so
 * subscribing with it succeeds and then receives NOTHING — which looks exactly
 * like a dead board. Use the subscriber account, which is the default here.
 *
 *   npm run hardware:listen
 *   MQ_TOPIC='flight-simulator/#' npm run hardware:listen
 */
import mqtt from 'mqtt';

const URL = process.env.MQ_URL ?? 'mqtt://192.168.2.214:1883';
const TOPIC = process.env.MQ_TOPIC ?? 'flight-simulator/#';
const USER = process.env.MQ_USER ?? 'flight_simulator_browser';
const PASS = process.env.MQ_PASS ?? 'admin@123';
const SECONDS = Number(process.env.MQ_SECONDS ?? 4);

const client = mqtt.connect(URL, {
  username: USER, password: PASS, reconnectPeriod: 0, connectTimeout: 5000,
});

let count = 0;

client.on('connect', () => {
  console.log(`connected to ${URL} as ${USER}, listening on ${TOPIC}\n`);
  client.subscribe(TOPIC, (err) => {
    if (err) { console.log(`subscribe refused: ${err.message}`); process.exit(1); }
  });
});

client.on('message', (topic, payload) => {
  count++;
  // The first few in full, then just the count: a 10 Hz stream scrolls a
  // terminal faster than anyone can read it.
  if (count <= 3) console.log(`${topic}  ${payload.toString()}`);
});

client.on('error', (err) => {
  console.log(`ERROR: ${err.message}`);
  process.exit(1);
});

setTimeout(() => {
  console.log(`\n${count} messages in ${SECONDS}s => ${(count / SECONDS).toFixed(1)} Hz`);
  if (count === 0) {
    console.log('\nNothing is publishing. Check, in this order:');
    console.log('  1. the Velxio sketch is running (its serial monitor shows "MQTT Published")');
    console.log('  2. you are using the SUBSCRIBER account — the publisher account');
    console.log('     connects successfully and then receives nothing, by ACL');
    console.log('  3. the topic matches the sketch\'s MQTT_TOPIC');
  }
  process.exit(0);
}, SECONDS * 1000);
