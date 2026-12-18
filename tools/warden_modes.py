# Generates the Warden's per-mode match openers and mode event lines (audio/warden/mo_*.mp3).
# Piper TTS, voice en-us-libritts-high speaker 92 (same as the other Warden lines), then the pirate-radio filter.
# Usage: python3 tools/warden_modes.py /path/to/en-us-libritts-high.onnx
import subprocess, sys, os
MODEL = sys.argv[1]
OUT = os.path.join(os.path.dirname(__file__), '..', 'audio', 'warden')
L = {
  # match openers (one per mode that is not a plain 1v1)
  'mo_tdm': 'Team deathmatch! Mint versus Pink! Every drop is a point, first crew to thirty walks free!',
  'mo_ctf': 'Capture the flag! Three on three! Steal their flag, bring it home, and keep your own!',
  'mo_rush': 'Flag rush! No teams, no guns, every convict for themselves! In one minute the flag lands. First one to touch it walks free!',
  'mo_drones': 'Drone hunt! No rivals tonight, just the swarm. Shoot anything that buzzes!',
  # events
  'mo_flag10': 'Ten seconds! The flag is coming down!',
  'mo_flagdown': 'The flag is down! Move, move, move!',
  'mo_rushwin': 'Flag grabbed! Somebody just bought their freedom!',
  'mo_captured': 'Flag captured!',
  'mo_taken': 'Your flag is on the move!',
}
FILT = ('silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse,'
        'highpass=f=170,lowpass=f=5200,acompressor=threshold=-20dB:ratio=4:attack=5:release=80:makeup=2,asoftclip=type=tanh,'
        'aecho=0.8:0.5:45:0.16,loudnorm=I=-16:TP=-1')
for k, text in L.items():
  wav = f'/tmp/mo_{k}.wav'
  subprocess.run(['piper', '-m', MODEL, '-s', '92', '--length_scale', '0.86', '-f', wav], input=text.encode(), check=True, capture_output=True)
  subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', wav, '-af', FILT, '-ar', '22050', '-ac', '1', '-b:a', '48k', os.path.join(OUT, k + '.mp3')], check=True)
print(len(L), 'clips')
