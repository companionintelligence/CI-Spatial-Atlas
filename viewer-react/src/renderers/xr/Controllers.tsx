/**
 * The controllers and hands of the XR library, with one difference: a model that cannot be loaded is
 * left out. In the library it stops the whole scene, and with it the ray the person points with.
 */
import { Component, Suspense, type ReactNode } from 'react';
import { DefaultXRController, DefaultXRHand, XRControllerModel, XRHandModel } from '@react-three/xr';

class OptionalModel extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(error: Error) {
    console.warn('[atlas] a controller or hand model could not be loaded', error);
  }

  override render() {
    return this.state.failed ? null : <Suspense>{this.props.children}</Suspense>;
  }
}

export function Controller() {
  return (
    <>
      <OptionalModel><XRControllerModel /></OptionalModel>
      <DefaultXRController model={false} />
    </>
  );
}

export function Hand() {
  return (
    <>
      <OptionalModel><XRHandModel /></OptionalModel>
      <DefaultXRHand model={false} />
    </>
  );
}
