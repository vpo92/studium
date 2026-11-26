/**
 * Fixtures calquées sur la structure réelle de la base `studium.prosopography`
 * (tableaux d'objets { value, meta, reference }).
 */

import { ObjectId } from 'mongodb';

export const FIXTURES = [
  {
    _id: new ObjectId('5f0f0f0f0f0f0f0f0f0f0f01'),
    reference: 1796,
    identity: {
      name: [{ value: 'MICHAEL Carnificis', meta: {} }],
      nameVariant: [
        { value: '$Michael CARNIFICIS$', meta: { names: ['Michael CARNIFICIS'] }, reference: ['CUP: IV, 81'] },
      ],
      datesOfActivity: [
        {
          value: '%1403-1403%',
          meta: {
            dates: [{ type: 'INTERVAL', startDate: { type: 'SIMPLE', date: 1403 }, endDate: { type: 'SIMPLE', date: 1403 } }],
          },
        },
      ],
      gender: [{ value: 'male', meta: { isComment: false, isLink: false } }],
      status: [{ value: 'Maître', meta: {} }],
    },
    origin: {
      diocese: [{ value: 'Diocèse de Chartres.', meta: { institutions: ['Chartres.'] }, reference: ['CUP: IV, 81'] }],
    },
    extras: { activityMediane: 1403 },
  },
  {
    _id: new ObjectId('5f0f0f0f0f0f0f0f0f0f0f02'),
    reference: 42,
    identity: {
      name: [{ value: 'JEAN Debethon', meta: {} }],
      gender: [{ value: 'female', meta: {} }],
      status: [],
    },
    extras: { activityMediane: 1350 },
  },
  {
    _id: new ObjectId('5f0f0f0f0f0f0f0f0f0f0f03'),
    reference: null,
    mystery: { from: 1400, to: 1410 },
  },
];
