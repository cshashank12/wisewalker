# WalkWise: Face Play and three movement games

## Outcome

Add seven distinct games to the existing Play hub, not a second arcade. Adults
get a comfortable after-meal march and a seated desk break. Children and
families can make music, remember a sequence, take turns, or create a picture.
Face Play is recreational, not therapy, an emotion detector, or a workout.
Existing games keep their controls, camera startup, scoring and logging.

## What players can do

| Game | Audience | A successful turn |
| --- | --- | --- |
| Lantern Walk | Adults | March in place to establish a comfortable cadence. Repeating that rhythm lights lanterns along a path. Low alternating steps count; moving faster than the established pace earns no extra points. A pause lets the player find their rhythm again. |
| Buddy Says | Kids | Watch a buddy demonstrate a short sequence of left-hand, right-hand or both-hands-up gestures. Copy it from memory to add a move. A miss replays the sequence without taking a life. |
| Family Mural | Kids and family | One person at a time traces a guided stroke with a hand or pointer. Finishing the stroke adds it to the picture and prompts a handoff. Reveal the shared mural, not competing scores. No simultaneous tracking or identifying players. |
| Silent Sound Studio | Adults and kids | Shape "oo" and "ee" silently to match a short visual melody. Then choose the shapes to compose and replay a little tune. Optional synthesized notes; the visual notes work when muted. No microphone. |
| Firefly Garden | Adults | A small smile lights a firefly; relaxing releases it into the garden. Holding or exaggerating a smile does not earn extra fireflies. |
| Eyebrow Elevator | Kids | Raise brows to lift the car one floor, then relax to open its doors and reveal a passenger. Holding the raised pose does not keep advancing floors. |
| Mirror Mischief | Kids and family | Copy a buddy's two facial movements in order. Then create a short sequence for the buddy to echo back. A mismatch offers another demonstration. |

Show shared games in the relevant audience tabs without duplicating their
engines. Face Play is a filter in both tabs; all four face games are seated.
Offer 30- and 60-second face rounds. Keep the existing length choices for
movement rounds. Never cut a round's result short of showing what was made.

## Inputs and privacy

The three movement games use the existing body tracker and offer keyboard or
pointer practice. The face games offer **Use camera** or **Play with keys or
touch** before requesting the camera. Practice does not access the camera or
download the face model. Camera mode loads a face landmarker on demand and
processes video on this device. Request video only. Never record or transmit
video, landmarks, expression measurements or player sequences. Discard
in-memory inputs and sequences when the round closes; only local kids' scores
and stars may persist.

Face setup asks for one comfortably framed face and a relaxed starting
expression, not visible hips or a standing calibration. Translate face
measurements into a small vocabulary: rounded lips, spread lips, smile, raised
brows and rest. Interpret only the game's relevant gestures. Require stable
changes relative to the player's own neutral pose; one held expression is one
action. Do not grade strength, symmetry, or speed. A dropped face is not a
return to rest. Pause on tracking loss and resume from a fresh neutral pose.
If permission is denied or tracking cannot start, explain the problem and
offer practice; never silently score motion-zone guesses as expressions.
Release tracks and the model on exit, retry or switch to practice.

## Integration and results

Use the existing game catalog, stage entry, buddies, mute and reduced-motion
preferences. Keep game rules deterministic and separate from camera input and
rendering. Feedback must be visible without audio or color alone. Expose
labeled, focusable practice controls for the same actions; keys and touch
must play the games, not just skip to results.

Face results show the creation or completed actions and time. No calorie
estimate, workout save or co-play logging for face games, even with a camera.
Kids' scores remain local. Movement rounds keep the existing distinction
between camera, solo kids, co-play and practice. No backend changes.

## Verification

- Exercise each game's success, retry and held-input paths, including composing
  and replaying, role reversal, alternating mural turns and comfortable cadence.
- Verify neutral calibration, lost-face recovery, no repeated score from a held
  gesture, and understandable camera-denial/model-failure states.
- Walk through hub discovery, four face games in their intended audiences,
  keyboard/touch play, results, replay and cleanup. Check that facial play
  cannot log a workout and that existing local kids' scores survive.
- Run the existing Play tests and frontend production build. Distinguish tests
  using supplied tracker data from any hands-on camera check on real hardware.
