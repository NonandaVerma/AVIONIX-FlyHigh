# Flight Simulator --- Technology Stack Guide

> **Reconciliation Notice (`2026-12-11`):** Historical Phase 0/1 explanatory guide and mentor Q&A notes. Several early statements below have since been superseded: (1) production aircraft promoted from **`c172p` to `c172s`**; (2) continuous telemetry lives in transferable `Float64Array` (`SimulationClient.js`), **never** in Zustand; (3) real terrain + USGS NAIP imagery (`RealTerrain.jsx` + `3d-tiles-renderer`) replaced procedural-only terrain as default; (4) Phases 2, D, E, G, H, four-zone HUD, and `InstructorPanel` are now implemented. For current architecture & status, see [`PROJECT_STATUS.md`](../../PROJECT_STATUS.md) and [`ARCHITECTURE.md`](../../ARCHITECTURE.md).

> **Purpose of this document:** Explain what each technology in this
> project does, why we use it, how the technologies work together, and
> what role each one plays in building our browser-based 3D flight
> simulator.
>
> This guide is written as a long-term reference. You should be able to
> return to it months or years later, read it from the beginning, and
> understand the architecture without needing to remember the original
> discussions.

------------------------------------------------------------------------

## 1. First, what is a technology stack?

A **technology stack** is the collection of programming languages,
libraries, frameworks, tools, and systems used together to build an
application.

A project usually needs to solve several different problems. One
technology rarely handles all of them well.

Our flight simulator needs to:

1.  Display an application interface and cockpit controls.
2.  Render a 3D aircraft and 3D environment.
3.  Calculate how the aircraft actually flies.
4.  Send pilot inputs to the flight simulation.
5.  Display live aircraft instruments and telemetry.
6.  Play engine, wind, warning, and cockpit sounds.
7.  Keep the application responsive while simulation calculations are
    running.

Each technology in our stack has a particular responsibility.

**An important principle:** These technologies are not all alternatives
to one another. Many of them solve different parts of the same problem
and are designed to work together.

------------------------------------------------------------------------

## 2. Our agreed technology stack

  -----------------------------------------------------------------------
  Technology                          Main responsibility in this project
  ----------------------------------- -----------------------------------
  React                               Builds and organizes the
                                      application interface

  JavaScript                          The programming language used for
                                      application logic

  Vite                                Runs the development server and
                                      builds the application

  Three.js                            Renders the 3D aircraft, cockpit,
                                      and environment

  React Three Fiber (R3F)             Connects React components to
                                      Three.js

  Drei                                Provides useful ready-made helpers
                                      for R3F

  GSAP                                Animates visual elements and
                                      transitions

  Zustand                             Manages shared application and
                                      interface state

  JSBSim                              Calculates aircraft flight dynamics

  WebAssembly (WASM)                  Allows compiled JSBSim code to run
                                      in the browser

  Web Workers                         Can run simulation work away from
                                      the browser's main thread

  Web Audio API                       Provides browser-native audio
                                      capabilities

  Howler.js (optional)                Simplifies common audio tasks

  3D Tiles Renderer (future option)   Can load geographical 3D Tiles data
                                      into a Three.js scene
  -----------------------------------------------------------------------

The stack is deliberately divided into responsibilities. The most
important separation is:

-   **JSBSim calculates how the aircraft behaves.**
-   **Three.js displays the aircraft and the world.**
-   **React builds the application and cockpit interface.**

A visually convincing aircraft is not automatically a flight simulator.
The aircraft's movement must be driven by actual flight-dynamics
calculations.

------------------------------------------------------------------------

# 3. Each technology explained

## 3.1 React --- The application interface

**What React does in our project**

React is responsible for organizing the parts of the application that
the user sees and interacts with, including:

-   Main menu and simulator launch screen.
-   Cockpit interface and instrument displays.
-   Throttle, yoke, rudder, flap, and landing-gear controls.
-   Settings and configuration screens.
-   Pause menu and other interface panels.
-   Aircraft selection screens if we add more aircraft later.

**Why it is useful**

As the project grows, we do not want the entire interface written as one
enormous piece of code. React lets us split the application into
manageable, reusable components.

For example, an airspeed indicator can be its own component. The same
component can be maintained or improved without rewriting the entire
cockpit.

**What React does not do**

React does not calculate aerodynamic forces, simulate an engine, or act
as the 3D graphics engine. Those jobs belong to other parts of the
stack.

**Remember:** React manages the application's interface and component
structure.

------------------------------------------------------------------------

## 3.2 JavaScript --- The programming language

**What JavaScript does in our project**

JavaScript connects the different systems. It handles application logic,
user input, communication with the simulation module, data conversion,
and updates to the interface and 3D scene.

For example, JavaScript can:

1.  Read a throttle control input.
2.  Send the input to the JSBSim integration layer.
3.  Receive updated aircraft telemetry.
4.  pass the aircraft state to the rendering system.
5.  Update the displayed instrument values.

**Why it is useful**

It is the main language that ties the browser application together.

**Project preference:** Use JavaScript, not TypeScript, unless a major
architectural decision is discussed and explicitly approved.

**Remember:** JavaScript is the language; React and the other libraries
provide tools built around it.

------------------------------------------------------------------------

## 3.3 Vite --- Development server and build tool

**Why it is useful**

It gives us a convenient development workflow. We can change code, see
updates in the browser, and build the application when it is ready.

**What Vite does not do**

Vite does not simulate aircraft physics or render the aircraft in 3D. It
helps us develop and package the application.

**Remember:** Vite is the development and build tool, not the simulator
engine.

------------------------------------------------------------------------

## 3.4 Three.js --- The 3D graphics engine

**What it is**

Three.js is a JavaScript library for creating and rendering 3D graphics
in a web browser.

**What it does in our project**

Three.js is responsible for drawing the 3D world that the pilot sees.
This can include:

-   The Cessna 172P aircraft model.
-   The cockpit and its visible controls.
-   The runway and airport environment.
-   Terrain, sky, clouds, and lighting.
-   Buildings and other 3D objects.
-   Cameras, materials, and visual effects.

Three.js creates and renders the 3D scene. It can also update an
object's visual position and orientation when it receives new values.

**A crucial distinction**

Three.js can make an aircraft model move forward, turn, or rotate. But
moving a 3D model does not mean that the aircraft is following real
flight physics.

For example, Three.js can display an aircraft climbing. It does not, by
itself, calculate whether the aircraft has enough lift, how much drag it
experiences, or how the engine responds to throttle.

Those calculations are the responsibility of the flight-dynamics system,
JSBSim.

**Why it is useful**

It provides the visual 3D environment for the simulator and gives us
control over how the aircraft, cockpit, and scenery are displayed.

**Remember:** Three.js draws the 3D world; it is not our authoritative
flight-physics engine.

------------------------------------------------------------------------

## 3.5 React Three Fiber (R3F) --- Connecting React and Three.js

**What it is**

React Three Fiber is a React renderer for Three.js. It allows us to
describe and organize Three.js scenes using React components.

**What it does in our project**

Instead of manually creating and managing every Three.js object in one
large JavaScript file, we can organize the 3D scene into reusable
components.

Conceptually, a simple 3D object could be described like this:

``` jsx
function ExampleObject() {
  return (
    <mesh>
      <boxGeometry />
      <meshStandardMaterial />
    </mesh>
  );
}
```

This example creates a basic 3D mesh through React-style code. It is
only an illustration, not an aircraft implementation.

Our scene can be divided into components such as:

-   `Aircraft`
-   `Cockpit`
-   `Runway`
-   `Terrain`
-   `Clouds`
-   `Airport`
-   `Camera`

**Why it is useful**

It lets us use React's component-based approach to organize the 3D scene
while still using Three.js for rendering.

**Relationship to Three.js**

-   Three.js is the underlying 3D engine.
-   R3F is the React integration layer that lets us build and manage
    Three.js scenes using React components.

R3F does not replace Three.js. It works with it.

**Remember:** R3F connects React's component model to the Three.js 3D
scene.

------------------------------------------------------------------------

## 3.6 Drei --- Ready-made helpers for React Three Fiber

**What it is**

Drei is a collection of helper components and utilities designed for
React Three Fiber.

**What it can help with in our project**

Depending on our implementation, Drei can provide useful helpers for:

-   Loading 3D models.
-   Cameras and camera controls.
-   Sky and environment setup.
-   3D text.
-   Shadows and lighting helpers.
-   Loading indicators.
-   Other common 3D scene tasks.

**Why it is useful**

Many common 3D tasks require reusable setup code. Drei provides existing
helpers so we do not need to build every utility from scratch.

**Relationship to the other 3D technologies**

-   Three.js provides the underlying 3D capabilities.
-   R3F makes those capabilities usable through React components.
-   Drei provides additional helpers for working with R3F.

**Remember:** Drei is a toolbox for React Three Fiber.

------------------------------------------------------------------------

## 3.7 GSAP --- Visual animation

**What it is**

GSAP (GreenSock Animation Platform) is a JavaScript animation library.

**What it does in our project**

GSAP can animate visual elements and transitions, such as:

-   A throttle lever moving smoothly.
-   A cockpit switch rotating.
-   A landing-gear lever changing position.
-   A camera transitioning between views.
-   Menus and interface panels opening or closing.
-   Other visual transitions.

**Important project rule: animation is not flight physics**

Suppose the pilot increases the throttle.

There are two separate things to update:

1.  The throttle lever's visible position.
2.  The actual throttle input sent to JSBSim.

GSAP may animate the lever's visual movement. JSBSim must receive the
real control input and calculate the aircraft's response.

GSAP must not be used to fake acceleration, lift, aircraft movement, or
other physical behaviour.

**Why it is useful**

It makes the interface and visual interactions smoother without taking
responsibility away from the flight simulation engine.

**Remember:** GSAP animates what the user sees; it does not calculate
how the aircraft flies.

------------------------------------------------------------------------

## 3.8 Zustand --- Shared application state

**What it is**

Zustand is a state-management library for JavaScript applications.

State is information that the application needs to keep track of and
share between components.

**Why our simulator needs shared state**

Consider the throttle control. When the pilot changes it, several parts
of the application may need the latest value:

-   The cockpit throttle control.
-   The simulation input system.
-   A control-status display.
-   Other interface elements.

Similarly, the latest aircraft telemetry may need to be displayed by
several instruments.

Zustand provides a way to organize and share application state without
passing every value through many layers of components.

**Illustrative state example**

``` js
{
  controls: {
    throttle: 0.7,
    flaps: 0,
    landingGear: true
  },
  simulation: {
    engineRunning: true
  },
  telemetry: {
    airspeed: 85,
    altitude: 2500,
    heading: 180
  }
}
```

These values are examples to explain the concept. They are not fixed
simulator settings or a complete state schema.

**An important architecture rule**

Zustand can store the latest control values and the latest telemetry
received from the simulation system.

However, it must not become a second flight-physics engine.

JSBSim should remain the authoritative source for calculated aircraft
behaviour. Zustand can hold the latest received results so that React
components and other application systems can access them.

**Why it is useful**

It helps keep controls, interface components, and telemetry displays
synchronized.

**Remember:** Zustand manages shared application state; JSBSim
calculates the flight dynamics.

------------------------------------------------------------------------

## 3.9 JSBSim --- The flight-dynamics engine

**What it is**

JSBSim is an open-source Flight Dynamics Model (FDM).

A flight-dynamics model calculates how an aircraft responds to its
controls, engine, aerodynamic forces, and environment.

This is one of the most important technologies in our simulator.

**Why we need it**

Our goal is not simply to display a 3D aircraft moving around an
airport. We want the pilot's inputs to produce believable aircraft
behaviour.

For example:

1.  The pilot increases throttle.
2.  The engine model responds to the throttle input.
3.  The aircraft accelerates according to the simulation.
4.  The pilot moves the control stick.
5.  The aircraft responds through its aerodynamic and flight-dynamics
    model.
6.  Its position, velocity, and orientation change as a result.

JSBSim performs the flight-dynamics calculations using the aircraft
model and its configuration.

Depending on the aircraft model and configuration, the simulation can
calculate information such as:

-   Aircraft position and velocity.
-   Airspeed and altitude.
-   Pitch, roll, and yaw.
-   Heading and vertical speed.
-   Engine-related values.
-   Aerodynamic forces such as lift and drag.
-   Responses to control inputs.

**Aircraft-specific configuration**

An aircraft does not fly like every other aircraft. A Cessna 172P has
different characteristics from a large passenger aircraft or a fighter
jet.

JSBSim uses aircraft-specific configuration data to describe the
simulated aircraft. This can include aerodynamic, engine, propulsion,
mass, landing-gear, and control-system information.

For our first aircraft, the intended model is the **Cessna 172P**.

The actual availability, completeness, compatibility, and correct
loading of the required Cessna configuration files must be verified
during implementation.

**What JSBSim does not do**

JSBSim is not our 3D graphics engine. It does not draw the cockpit,
aircraft model, runway, or scenery.

It calculates the aircraft's simulated behaviour. Three.js displays the
resulting aircraft state.

**Remember:** JSBSim calculates how the aircraft flies. Three.js
displays what that flight looks like.

------------------------------------------------------------------------

## 3.10 WebAssembly (WASM) --- Running compiled JSBSim in the browser

**What it is**

WebAssembly, commonly called WASM, is a format that allows compiled code
to execute in a web browser.

It is useful when we want to run code written in languages such as C or
C++ in a browser-based application.

**Why it matters for our project**

JSBSim is written in C++. Our application is written in JavaScript.

We need a way to run the JSBSim flight-dynamics engine inside the
browser and communicate with it from JavaScript.

One possible approach is to compile JSBSim into WebAssembly, commonly
using a toolchain such as Emscripten.

The conceptual flow is:

``` text
JSBSim source code (C/C++)
          |
          | Compile using a suitable WASM toolchain
          v
WebAssembly module (.wasm)
          |
          | Load and initialize in the browser
          v
JavaScript integration layer
          |
          | Send controls / receive simulation results
          v
React + Three.js simulator
```

**What does "JSBSim WASM integration" mean?**

It means making a compatible JSBSim build available to the browser as
WebAssembly, then writing the JavaScript integration needed to:

-   Load and initialize the module.
-   Load the required aircraft configuration and data files.
-   Send control inputs to the simulation.
-   Advance the simulation.
-   Read the updated aircraft state.
-   Pass that state to the rest of the application.

**Why it is useful**

It creates a path for running the flight-dynamics engine locally in the
browser. A separate backend server is not inherently required just to
perform the aircraft calculations.

**Important limitations to verify**

WebAssembly does not automatically make the integration complete. We
must verify:

-   The exact JSBSim WASM build works in the target browser.
-   Required Cessna 172P configuration files can be loaded.
-   The JavaScript interface can send all required control inputs.
-   Simulation steps can run continuously and reliably.
-   Telemetry can be extracted correctly.
-   File loading and paths work in the browser environment.
-   Performance is sufficient for the simulator.

**Remember:** WASM is the browser-execution route for compiled JSBSim
code. It is not a separate flight-physics model.

------------------------------------------------------------------------

## 3.11 Web Workers --- Background simulation processing

**What they are**

Web Workers allow JavaScript code to run in a background thread,
separate from the browser's main UI thread.

**Why this may help our simulator**

The browser's main thread is responsible for important interactive work,
including rendering updates and responding to user interactions.

Our simulator may also need to perform continuous flight-dynamics
calculations.

If heavy calculations block the main thread, the application can become
unresponsive or appear to stutter.

A Web Worker can potentially run the simulation integration separately
from the rendering and interface work.

**Possible architecture**

``` text
MAIN BROWSER THREAD
-------------------
React interface
Three.js / R3F rendering
Cockpit controls
Camera
Instrument displays
        |
        | Send control inputs
        v
WEB WORKER
----------
JSBSim WASM
Flight simulation stepping
Telemetry extraction
        |
        | Return aircraft state
        v
MAIN BROWSER THREAD
-------------------
Update aircraft rendering
Update cockpit instruments
Update application state
```

**Example of the flow**

1.  The pilot moves the throttle control.
2.  The main thread sends the updated input to the worker.
3.  The worker passes the input to JSBSim.
4.  JSBSim advances the simulation and calculates the new aircraft
    state.
5.  The worker sends the updated state back.
6.  The main thread updates the 3D aircraft and cockpit displays.

**Why it is useful**

It can help keep the interface and rendering responsive while simulation
calculations run.

**Important:** A Web Worker is an architectural option, not an automatic
requirement. We should first prove that JSBSim WASM works correctly.
Then we can decide whether moving it into a worker is appropriate and
beneficial.

**Remember:** Web Workers help separate background computation from the
interactive browser interface.

------------------------------------------------------------------------

## 3.12 Web Audio API --- Browser audio

**What it is**

The Web Audio API is a browser-native system for creating, processing,
and controlling audio.

**What it can do in our project**

It can support sounds such as:

-   Engine startup.
-   Engine idle.
-   Engine acceleration.
-   Wind and airflow.
-   Landing-gear operation.
-   Cockpit switches.
-   Warning alarms.
-   Other aircraft and environment sounds.

**Why it is useful**

Audio is an important part of the flight experience. The sound should
respond to the simulator's actual state where appropriate.

For example, engine audio should respond to engine operation and RPM
rather than always playing one identical sound regardless of the
aircraft's condition.

**Remember:** Web Audio API provides the browser's audio capabilities.

------------------------------------------------------------------------

## 3.13 Howler.js --- Optional audio helper

**What it is**

Howler.js is a JavaScript audio library that simplifies common audio
playback tasks.

**Why it may be useful**

It can make it easier to load, play, pause, loop, and manage sound
effects.

We do not necessarily need it. The browser's Web Audio API already
provides audio capabilities.

**Project decision**

Howler.js is optional. We should use it only if it makes our audio
implementation simpler or better.

**Remember:** Web Audio API is the browser-native audio system;
Howler.js is an optional convenience library.

------------------------------------------------------------------------

## 3.14 3D Tiles Renderer --- A possible future geographical-data tool

**What it is**

3D Tiles is a format for organizing and streaming large 3D geographical
datasets, such as terrain-related content and buildings.

A 3D Tiles renderer loads and displays compatible datasets.

The NASA-AMMOS `3DTilesRendererJS` project is one candidate Claude
investigated. Its compatibility, licensing, performance, and integration
with our selected versions of Three.js and R3F must be verified before
adoption.

**Why it may be useful later**

As the simulator grows, we may want to display:

-   Larger geographical areas.
-   More detailed terrain.
-   Buildings around airports.
-   Large cities.
-   Streamed geographical models.

Loading an entire large geographical environment at once can be
expensive. Tiled formats allow the application to load relevant pieces
at different levels of detail.

**Important project decision**

This is a possible future environment technology. It is not a
requirement for the first working flight simulator.

The initial simulator can use a simple runway, basic terrain, and sky
while we focus on real flight dynamics.

**Remember:** A 3D Tiles renderer helps display large geographical
datasets. It does not calculate aircraft flight physics.

------------------------------------------------------------------------

# 4. How all these technologies work together

The following example explains what happens when the pilot increases the
throttle.

## Example: Increasing throttle during a flight

### Step 1 --- The pilot interacts with the cockpit

The pilot moves the throttle control in the React-based cockpit
interface.

React manages the interface component and its interaction.

### Step 2 --- The application records the input

The new control value is made available to the application's control
system. Zustand can maintain the latest throttle value for the interface
and application logic.

GSAP may animate the visible throttle lever so that it moves smoothly.

### Step 3 --- The simulation receives the input

The JavaScript integration layer sends the throttle value to JSBSim
WASM.

If simulation processing is running in a Web Worker, the input is sent
to that worker.

### Step 4 --- JSBSim calculates the aircraft response

JSBSim processes the input using the aircraft's configured
flight-dynamics model.

It advances the simulation and calculates the resulting aircraft state.

### Step 5 --- The application receives telemetry

The updated simulation results are returned to the JavaScript
application.

These results may include airspeed, altitude, position, orientation,
engine information, and other values exposed by the simulation.

### Step 6 --- Three.js updates the aircraft

The rendering system receives the new aircraft state.

Three.js updates the aircraft's visual position and orientation so that
the displayed aircraft corresponds to the simulated aircraft.

R3F connects this scene to our React component structure. Drei can
provide supporting 3D helpers.

### Step 7 --- Cockpit instruments update

The latest telemetry is made available to the instrument components.

The airspeed indicator, altimeter, heading indicator, RPM display, and
other instruments update from the simulation results.

### Step 8 --- Audio responds

The audio system can update the engine sound based on relevant
simulation values, such as engine state and RPM.

The result is a connected simulator where the pilot's input affects the
simulated aircraft, and the aircraft's calculated response is reflected
in the 3D world, cockpit instruments, and audio.

------------------------------------------------------------------------

# 5. The most important distinction: physics versus visuals

This distinction must remain clear throughout development.

  -----------------------------------------------------------------------
  Responsibility                      Correct system
  ----------------------------------- -----------------------------------
  Calculate aircraft acceleration     JSBSim

  Calculate aerodynamic response      JSBSim

  Calculate simulated aircraft        JSBSim
  position and orientation            

  Calculate engine and flight         JSBSim
  behaviour                           

  Draw the 3D aircraft                Three.js

  Draw the cockpit and runway         Three.js

  Organize 3D scene components        React Three Fiber

  Provide reusable 3D helpers         Drei

  Animate a visible throttle lever    GSAP

  Manage shared interface and control Zustand
  state                               

  Display the latest telemetry        React interface components

  Run compiled JSBSim code in the     WebAssembly
  browser                             

  Potentially run simulation work in  Web Workers
  the background                      

  Play aircraft and environment       Web Audio API / optional Howler.js
  sounds                              
  -----------------------------------------------------------------------

**Non-negotiable simulation principle:** We must not use scripted
movement, GSAP animations, or manually invented telemetry to pretend
that the aircraft is flying realistically. The aircraft's simulated
behaviour must come from the flight-dynamics engine.

The rendering system should display the state produced by the
simulation, not invent a second version of the aircraft's behaviour.

------------------------------------------------------------------------

# 6. A simple mental model to remember the entire stack

Think of the simulator as a real aircraft with several connected
systems:

  -----------------------------------------------------------------------
  Real-world analogy                  Technology in our simulator
  ----------------------------------- -----------------------------------
  Aircraft interface and cockpit      React
  layout                              

  Language used to operate the        JavaScript
  application                         

  Workshop used to develop and        Vite
  package the application             

  Visual display system               Three.js

  Connection between the application  React Three Fiber
  and 3D display                      

  Toolbox for common 3D tasks         Drei

  Smooth visual movements             GSAP

  Shared information system           Zustand

  Aircraft's flight-dynamics model    JSBSim

  Browser-compatible compiled form of WebAssembly
  the flight engine                   

  Separate background processing      Web Workers
  system                              

  Audio system                        Web Audio API

  Optional audio convenience toolkit  Howler.js

  Future geographical-data display    3D Tiles Renderer
  system                              
  -----------------------------------------------------------------------

If you remember only three things, remember these:

1.  **React + JavaScript + Vite** give us the application and
    development foundation.
2.  **Three.js + R3F + Drei** give us the 3D aircraft, cockpit, and
    environment.
3.  **JSBSim + WASM** give us the actual flight simulation foundation.

The remaining technologies support state management, animation,
performance, audio, and future geographical scenery.

------------------------------------------------------------------------

# 7. What is the first thing we need to prove?

Before building a large cockpit or detailed environment, we need to
prove that our flight simulation foundation actually works.

The most important early technical milestone is:

**Can we run JSBSim in the browser using WebAssembly, load the Cessna
172P configuration, send control inputs, advance the simulation, and
retrieve meaningful aircraft telemetry?**

That should be tested before assuming the integration is complete.

A sensible verification sequence is:

1.  Load the JSBSim WASM module in Chrome.
2.  Confirm that the module initializes without errors.
3.  Load the Cessna 172P aircraft configuration and all required
    supporting files.
4.  Initialize the aircraft at a known starting condition.
5.  Send a basic control input.
6.  Advance the simulation repeatedly.
7.  Read the resulting aircraft state.
8.  Check that the values are valid and change in response to the
    inputs.
9.  Only then connect the results to the Three.js aircraft and cockpit.

This separates a genuine working flight engine from a 3D scene that only
looks like a simulator.

------------------------------------------------------------------------

# 8. Project architecture decisions to preserve

-   The project is a browser-based 3D flight simulator.
-   The first aircraft is the Cessna 172P.
-   The application uses React and JavaScript, not TypeScript.
-   Three.js is the 3D rendering engine.
-   React Three Fiber connects Three.js to React.
-   Drei provides 3D helpers.
-   GSAP is for visual animation, not flight physics.
-   Zustand manages shared application state; JSBSim remains
    authoritative for calculated aircraft telemetry.
-   JSBSim is the intended flight-dynamics engine, subject to successful
    browser/WASM integration.
-   WebAssembly is the proposed way to run compiled JSBSim code in the
    browser.
-   Web Workers may be used to separate simulation work from rendering,
    if testing supports that decision.
-   Web Audio API is the audio foundation; Howler.js remains optional.
-   Detailed geographical scenery is a later enhancement, not a blocker
    for the first working aircraft.
-   CesiumJS and geographical-data approaches have been investigated
    separately. They must not silently replace the agreed Three.js/R3F
    foundation.
    **OUTCOME (settled, 2026-12): CesiumJS was REJECTED and never
    adopted.** Tiled terrain is served by `3d-tiles-renderer` inside the
    Three.js/R3F scene. This bullet is the original requirement, not a
    description of what was built — see ARCHITECTURE.md invariant 5.
-   Prefer free and open-source tools and assets, verify licences, and
    avoid paid services or unexpected usage-based costs.
-   Do not make major technology replacements or remove agreed
    functionality without discussing the reason first.

------------------------------------------------------------------------

## Final takeaway

We are not building just a 3D airplane model. We are building a
connected browser application in which a real flight-dynamics engine
calculates the aircraft's behaviour, the 3D engine displays that
behaviour, the cockpit lets the pilot control it, and the instruments
and audio respond to the resulting simulation state.

Every technology in this stack exists to support one part of that larger
system.


-------------------------------------------------------------
## Imporise the info later :

he will ask me that did i creatde teh dummy runaway or taken any coordinated or how these coordinates or view this whole runaway is rednering what to say expalin in easy lnaguge
Here's the honest answer, in plain language.

Short version for your mentor
"The runway and airport are not from a real geographic dataset — I built them myself as 3D geometry. But they are placed at real-world coordinates, and those coordinates are what the flight model actually uses."

That's the key distinction: real coordinates, self-made geometry.

What's real vs. what I made
Thing	Where it comes from
Airport choice — Half Moon Bay, KHAF, California	A real airport
Latitude / longitude / field elevation (37.5134, −122.5011, 66 ft)	Typed in by me — real airport, but numbers not yet verified against official FAA data
Runway shape, markings, edge lights	Drawn by me in Three.js — flat planes and boxes
Taxiway, hangars, FBO, windsock	Drawn by me
Terrain hills and coastline	Generated by code (noise maths), not real elevation data
Satellite imagery	None — there is no photographic imagery anywhere
So: it's a hand-built training airport that happens to sit at Half Moon Bay's real coordinates.

How the coordinates actually drive it
This is the part worth explaining, because it's the genuinely engineered bit:

I give JSBSim the real lat/lon/elevation as the aircraft's starting point. JSBSim is a proper flight-dynamics engine — it works in real geographic coordinates internally and flies the aircraft across the actual curved Earth.

JSBSim reports back the aircraft's position as latitude, longitude, altitude every step.

A conversion function turns that into local metres — "how many metres east and north of the airport am I?" — so Three.js can draw it. That's in src/utils/units.js (geodeticToEnu).

The runway I drew sits at the origin of that local grid, rotated to the runway's compass heading.

So when the aircraft moves on screen, it's because JSBSim changed its real latitude and longitude — not because I'm sliding a model around.

If he pushes further
Two things to say before he spots them:

The coordinates aren't verified yet. I took them from memory. They're close but not checked against the FAA's official database. It doesn't affect how the aircraft flies, because everything is self-consistent — but the moment real satellite imagery gets overlaid, any error would show as a misalignment. It's flagged in a comment in src/environment/airports.js.

The world is a flat plane, not a globe. Accurate near the airport, drifts over long distances (the Earth curves away ~780 m at 100 km). Fine for circuits around one airfield; it's a documented Phase 4 item.

Why it was built this way
Worth saying plainly: real terrain was deliberately deferred. The research is already done — docs/research/geospatial-data-sources.md identifies free, public-domain USGS elevation and 1-metre NAIP imagery, no API key, no cost. It was parked on purpose so effort went into the flight model and cockpit first, which is the harder and more important half.

## bottom line 
The bottom line: 45831 steps · worst 4.500 ms/step · 481 batch/s
Part	What it means
45831 steps	How many physics calculations JSBSim has run since you loaded the page. It ticks at 120 per second, always.
worst 4.500 ms/step	The slowest single physics step so far. A high-water mark — it only ever goes up. The budget is 8.33 ms, so 4.5 is comfortably inside it.
481 batch/s	How many telemetry packets per second are arriving from the physics worker into the browser's main thread.
And the 383.9 s at the top of the panel is simulated time — how long the aircraft has existed. Check the maths: 45831 ÷ 120 = 382 seconds. It matches, which is the proof that physics is running at exactly the intended rate.

"Why does it count when the plane is just standing there?"
Because standing still is a physics result, not an absence of physics.

Every 1/120th of a second JSBSim is still calculating:

gravity pulling the aircraft down
the landing gear springs pushing back up
friction and the parking brake holding the wheels
the engine state, fuel, air pressure at that altitude
It computes all that, concludes "net force ≈ zero, so don't move", and the aircraft stays put. That is the correct answer — it just happens to be a boring one.

A good way to put it to your mentor: the aircraft isn't parked because the simulation is off; it's parked because the simulation says the forces balance. If you release the parking brake on a slope, it would roll — same code, different answer.

The three indicators: GND / ENG / STALL
These are status lamps, lit from real simulation state:

Lamp	Lit when	Source
GND	Weight is on the wheels	JSBSim's weight-on-wheels for the three gear legs
ENG	The engine is actually running	JSBSim's set-running — true combustion, not just the starter turning
STALL	The wing is stalled while airborne	Angle of attack above ~13°
In your screenshot GND is lit, ENG and STALL are dark — on the ground, engine off. Correct.

One detail worth mentioning: these only update when they change, not 120 times a second. The worker watches for the moment a flag flips and sends a single message. The continuously-changing numbers (airspeed, altitude) bypass React entirely and write straight to the screen. That's deliberate — pushing 120 updates a second through React would make the whole interface stutter.

One thing in your screenshot worth noticing
Throttle reads 22% but Engine RPM reads 0. That's not a bug — it's the throttle lever being open with the engine not started. The lever position and the engine's response are two different things, which is exactly the separation we want: you command, the simulation decides what happens.

## The throttle control slider 

Two different things, deliberately:

The slider = what you're asking for (the command).
The bar underneath = what the engine is actually set to (the result, read back from JSBSim).

Why separate them at all
This is the core rule of the whole project: a control must never pretend to do something. So the flow is strictly one-way:


you move the slider
   → a command is sent to JSBSim        ("I want 33%")
   → JSBSim decides what actually happens
   → the bar shows what JSBSim reports back   ("throttle is at 33%")
The bar is not a copy of the slider. It's a separate value read from the flight model (fcs/throttle-pos-norm). If the two disagree, something is genuinely wrong — a broken link between the UI and the physics.

So the bar is really a proof-of-receipt: it shows the command landed in the simulation, rather than just moving a graphic on screen.

Being honest about the throttle specifically
For the C172's throttle, JSBSim applies the command more or less instantly, so in practice the two usually look identical. The bar isn't showing dramatic lag — it's showing agreement.

Where the distinction is genuinely visible is flaps. Select 30°, and:

the commanded value jumps to 30° immediately
the actual flap position crawls there over several seconds, because flaps physically take time to extend
Same idea, but there you can watch the gap.

Same with the engine: open the throttle with the engine off and the throttle position moves, but RPM stays at 0 — you can command all you like; the simulation decides.

Because it's the difference between a simulator and an animation. A fake cockpit moves a lever and plays a matching animation. Here the lever writes a number into the flight model, and the display reads back whatever the flight model did with it. The bar is the visible evidence of that loop being closed.

It's the same pattern everywhere in the cockpit — the 3D throttle knob, the keyboard, and that slider are all just writers of the same one command value, and the instruments all read the result. That's why moving the 3D knob also moves this slider, and vice versa.

To be clear: that's describing what we deliberately did not build. Ours is the real kind. Let me show you rather than claim it.

A fake cockpit would be: you drag a lever, a lever animation plays, and separately the aircraft is moved along a path. The lever and the aeroplane never actually talk — it looks right and controls nothing.

Ours works the opposite way: dragging the lever writes a number into JSBSim, and JSBSim decides what the aeroplane does. There's no animation path for the aircraft at all — it can only move because physics moved it.

Here's the proof, run just now:

Read those lines as evidence:

"Dragging the 3D throttle changes the JSBSim input — 0.00 → 0.56" — a real mouse drag on the knob inside the 3D cockpit, and JSBSim's throttle went from 0 to 0.56. Not an animation; the flight model's input changed.
"UI panel change reaches the 3D cockpit control" — move the side-panel slider, the 3D knob moves too.
"Keyboard throttle moves the same authoritative value" — press Shift, same number moves.
"Clicking the parking brake toggles it — 1 → 0" — the brake actually releases in the physics.
Three different ways to touch the throttle, one number in the flight model. That's what makes it real rather than three disconnected animations.

How I made faking structurally impossible
The physics runs in a Web Worker — a separate thread. The rendering code cannot reach it. The only connection is:

a small block of memory going in with your commands
a small block coming out with the aircraft's state
So there is no code path where a lever animation could move the aeroplane, even by mistake. The aircraft's position comes from JSBSim's latitude and longitude, full stop.

The flight test proves the other half: it takes off at 67 kt, climbs at ~700 fpm, and lands at −173 fpm. Those aren't numbers I chose — they're what the aerodynamics produced, and they match the real Cessna 172's published figures. You can't get that from scripted animation.

The one place I do use animation
Honesty matters here: GSAP animates the visual position of a lever — so it glides instead of snapping. But the value is already committed to JSBSim before the animation starts. The animation is a picture of a decision that's already been made. It never feeds back.

Same with the propeller: it spins at a rate derived from real RPM, but the spin doesn't produce thrust — JSBSim's engine model does.

So: your cockpit is functional. 






-----
