# Generates the Warden's fight-night intro clips (audio/warden/fn/*.mp3).
# Piper TTS, voice en-us-libritts-high speaker 92 (same as the other Warden lines), then a pirate-radio filter.
# Usage: python3 tools/warden_fightnight.py /path/to/en-us-libritts-high.onnx [--all]
import subprocess, sys, os, json
MODEL = sys.argv[1]
OUT = os.path.join(os.path.dirname(__file__), '..', 'audio', 'warden', 'fn')
os.makedirs(OUT, exist_ok=True)
L = {
  # corners: one per species, red = you, blue = the rival
  'red_human': 'In the red corner! Flesh, bone, and bad decisions!',
  'red_humanoid': 'In the red corner! Half convict, half lab accident!',
  'red_robot': 'In the red corner! Scrap metal with a grudge!',
  'blue_human': 'And in the blue corner! All human. Zero remorse!',
  'blue_humanoid': 'And in the blue corner! Spliced, stitched, and ready to bleed!',
  'blue_robot': 'And in the blue corner! A walking warranty violation!',
  # crimes (CRIMES table + preset fighters)
  'c_pirate': 'Convicted of pirate broadcasting!',
  'c_heist': 'Convicted of a mega corp data heist!',
  'c_chassis': 'Convicted of illegal chassis mods!',
  'c_vandal': 'Convicted of vandalizing Omni Pardon property!',
  'c_music': 'Convicted of running contraband music!',
  'c_vending': 'Convicted of sabotaging the corp vending grid!',
  'c_photo': 'Convicted of photographing classified sites!',
  'c_lottery': 'Convicted of rigging the state lottery!',
  'c_biomod': 'Convicted of illegal bio modification!',
  'c_shutdown': 'Convicted of refusing shutdown!',
  'inmate': 'Inmate number',
  # ENDLESS WAVES: kill confirmed (short, varied) + next convict intro
  'k_1': 'Convict down!', 'k_2': "That's a confirmed kill!", 'k_3': 'Lights out!', 'k_4': 'Off the air!',
  'k_5': 'Flatlined on live TV!', 'k_6': 'Scratch one convict!', 'k_7': 'Ratings spike!', 'k_8': 'Bag it and tag it!',
  'k_9': 'Cancelled. Permanently!', 'k_10': 'Body count rising!', 'k_11': 'Signal lost!', 'k_12': "And they're done!",
  'k_head1': 'Headshot! Clean!', 'k_head2': 'Right between the eyes!',
  'nx_1': 'Next up!', 'nx_2': 'Fresh meat!', 'nx_3': 'Incoming!', 'nx_4': 'Here comes',
  # preset names spoken whole
  'p_mochi_drop': 'Mochi Drop!', 'p_gasket': 'Gasket!', 'p_shutter': 'Shutter!', 'p_pixie_tape': 'Pixie Tape!',
  'p_shellback': 'Shellback!', 'p_unit_404': 'Unit four oh four!', 'p_no-name': 'No name!',
}
WORDS = [  # keep in sync with CALL_A + CALL_B in js/game.js
  'STATIC', 'KILO', 'CHROME', 'DEAD', 'NEON', 'GLITCH', 'RUST', 'HEX', 'FUZZ', 'SCRAP', 'TAPE', 'LO-FI', 'NULL', 'WIRE', 'DIAL', 'BLOCK', 'VINYL',
  'SODA', 'ACID', 'AMP', 'ASH', 'BLACKOUT', 'BURN', 'CHALK', 'CINDER', 'CROOK', 'DUST', 'FERAL', 'FUSE', 'GRIT', 'HAZARD', 'IRON', 'JINX',
  'LOCKDOWN', 'MERCY', 'MURK', 'NOISE', 'OZONE', 'PIRATE', 'PULSE', 'RIOT', 'SALT', 'SHIV', 'SIREN', 'SMOG', 'SNARL', 'SOOT', 'SPOOK', 'STRAY',
  'SULFUR', 'TOXIC', 'VOLT', 'WRECK', 'ZERO', 'RAT', 'BEAT', 'BYTE', 'HOUND', 'GHOST', 'KID', 'QUEEN', 'SAINT', 'SPARK', 'JAW', 'FANG', 'MOTH',
  'DRIFT', 'CRASH', 'BOLT', 'HISS', 'ANTENNA', 'BANDIT', 'BONES', 'BRUISER', 'CROW', 'DOG', 'FLY', 'GOBLIN', 'GRIN', 'HORNET', 'JACKAL', 'KNUCKLE',
  'LIZARD', 'MAGPIE', 'MONGREL', 'PHANTOM', 'PUNK', 'RASCAL', 'ROACH', 'SHADE', 'SKULL', 'SNAKE', 'SPIDER', 'STITCH', 'TOOTH', 'VANDAL', 'VIPER',
  'WASP', 'WEASEL', 'WIDOW', 'WOLF', 'ZOMBIE']
SAY = {'LO-FI': 'Low fi', 'BYTE': 'Bite'}
for w in WORDS: L['w_' + w.lower()] = (SAY.get(w, w.title())) + '!'
ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
TENS = {20: 'twenty', 30: 'thirty', 40: 'forty', 50: 'fifty', 60: 'sixty', 70: 'seventy', 80: 'eighty', 90: 'ninety'}
for i, t in enumerate(ONES): L[f'n_{i}'] = t.title() + '!'
for n, t in TENS.items(): L[f'n_{n}'] = t.title() + '!'
FILT = ('silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse,'
        'highpass=f=170,lowpass=f=5200,acompressor=threshold=-20dB:ratio=4:attack=5:release=80:makeup=2,asoftclip=type=tanh,'
        'aecho=0.8:0.5:45:0.16,loudnorm=I=-16:TP=-1')
for k, text in L.items():
  if os.path.exists(os.path.join(OUT, k + '.mp3')) and '--all' not in sys.argv: continue  # only new clips unless --all
  wav = f'/tmp/fn_{k}.wav'
  subprocess.run(['piper', '-m', MODEL, '-s', '92', '--length_scale', '0.86', '-f', wav], input=text.encode(), check=True, capture_output=True)
  subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', wav, '-af', FILT, '-ar', '22050', '-ac', '1', '-b:a', '48k', os.path.join(OUT, k + '.mp3')], check=True)
json.dump(sorted(L.keys()), open(os.path.join(OUT, 'index.json'), 'w'))
print(len(L), 'clips')
